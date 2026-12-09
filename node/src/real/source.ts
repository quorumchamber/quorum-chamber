// Where weights come from. A machine reads only the tensors it needs: over HTTP range requests from a Hugging Face
// mirror when online, or from a folder of .safetensors files when the room is offline. Nothing else changes.
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type TensorInfo = { dtype: string; shape: number[]; start: number; end: number; shard: string };

export interface TensorSource {
  readonly label: string;
  info(name: string): Promise<TensorInfo>;
  read(name: string): Promise<Uint8Array>;
  readJson<T>(file: string): Promise<T>;
}

type Header = Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] } | Record<string, string>>;

abstract class Safetensors implements TensorSource {
  abstract readonly label: string;
  private map: Promise<Record<string, string>> | null = null;
  private headers = new Map<string, Promise<{ base: number; tensors: Header }>>();

  protected abstract range(file: string, start: number, end: number): Promise<Uint8Array>;
  abstract readJson<T>(file: string): Promise<T>;

  private weightMap() {
    this.map ??= this.readJson<{ weight_map: Record<string, string> }>('model.safetensors.index.json')
      .then((j) => j.weight_map)
      .catch(() => ({}) as Record<string, string>);
    return this.map;
  }

  private header(shard: string) {
    let h = this.headers.get(shard);
    if (!h) {
      h = (async () => {
        const len = Number(Buffer.from(await this.range(shard, 0, 8)).readBigUInt64LE(0));
        const json = JSON.parse(Buffer.from(await this.range(shard, 8, 8 + len)).toString('utf8')) as Header;
        return { base: 8 + len, tensors: json };
      })();
      this.headers.set(shard, h);
    }
    return h;
  }

  async info(name: string): Promise<TensorInfo> {
    const shard = (await this.weightMap())[name] ?? 'model.safetensors';
    const h = await this.header(shard);
    const t = h.tensors[name] as { dtype: string; shape: number[]; data_offsets: [number, number] } | undefined;
    if (!t || !('data_offsets' in t)) throw new Error(`${this.label}: no tensor ${name}`);
    return { dtype: t.dtype, shape: t.shape, start: h.base + t.data_offsets[0], end: h.base + t.data_offsets[1], shard };
  }

  async read(name: string): Promise<Uint8Array> {
    const i = await this.info(name);
    return this.range(i.shard, i.start, i.end);
  }
}

/** A Hugging Face repository at a fixed revision, read with range requests. */
export class HubSource extends Safetensors {
  readonly label: string;
  constructor(readonly repo: string, readonly revision: string, readonly base = 'https://huggingface.co') {
    super();
    this.label = `${repo}@${revision.slice(0, 7)}`;
  }

  private url(file: string) {
    return `${this.base}/${this.repo}/resolve/${this.revision}/${file}`;
  }

  async readJson<T>(file: string): Promise<T> {
    const res = await fetchRetry(this.url(file), {});
    return (await res.json()) as T;
  }

  protected async range(file: string, start: number, end: number): Promise<Uint8Array> {
    const res = await fetchRetry(this.url(file), { range: `bytes=${start}-${end - 1}` });
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length !== end - start) throw new Error(`${file}: asked for ${end - start} bytes, got ${buf.length}`);
    return buf;
  }
}

/** A local folder holding the same files: model.safetensors.index.json, the shards, tokenizer.json. */
export class FolderSource extends Safetensors {
  readonly label: string;
  constructor(readonly dir: string) {
    super();
    this.label = dir;
  }

  async readJson<T>(file: string): Promise<T> {
    return JSON.parse(await readFile(join(this.dir, file), 'utf8')) as T;
  }

  protected async range(file: string, start: number, end: number): Promise<Uint8Array> {
    const fh = await open(join(this.dir, file), 'r');
    try {
      const buf = new Uint8Array(end - start);
      let off = 0;
      while (off < buf.length) {
        const { bytesRead } = await fh.read(buf, off, buf.length - off, start + off);
        if (bytesRead === 0) throw new Error(`${file}: short read`);
        off += bytesRead;
      }
      return buf;
    } finally {
      await fh.close();
    }
  }
}

async function fetchRetry(url: string, headers: Record<string, string>, tries = 5): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(120_000) });
      if (res.ok) return res;
      last = new Error(`${res.status} ${url.split('/resolve/')[1] ?? url}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
  throw last;
}

/** Run `fn` over `items` with at most `n` in flight. */
export async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}
