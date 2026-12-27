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
  /** Part of one file, for whoever already knows where to look. */
  bytes?(file: string, start: number, end: number): Promise<Uint8Array>;
}

type Header = Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] } | Record<string, string>>;

abstract class Safetensors implements TensorSource {
  abstract readonly label: string;
  private map: Promise<Record<string, string>> | null = null;
  private headers = new Map<string, Promise<{ base: number; tensors: Header }>>();

  protected abstract range(file: string, start: number, end: number): Promise<Uint8Array>;
  abstract readJson<T>(file: string): Promise<T>;

  bytes(file: string, start: number, end: number) { return this.range(file, start, end); }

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

/** A Hugging Face repository at a fixed revision, read with range requests. Each shard's redirect to the storage CDN is
 *  resolved once and reused until it is about to expire, so a machine pulling hundreds of tensors asks the Hub a
 *  handful of times, not hundreds. */
export class HubSource extends Safetensors {
  readonly label: string;
  private cdn = new Map<string, Promise<{ url: string; at: number }>>();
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

  private async resolve(file: string): Promise<{ url: string; at: number }> {
    let url = this.url(file);
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetchRetry(url, {}, 8, 'manual');
      const loc = res.headers.get('location');
      await res.body?.cancel();
      if (res.status < 300 || res.status >= 400 || !loc) return { url, at: Date.now() };
      url = new URL(loc, url).toString();
      if (!url.startsWith(this.base)) return { url, at: Date.now() };
    }
    throw new Error(`${file}: too many redirects`);
  }

  private async cdnUrl(file: string, fresh = false) {
    let p = this.cdn.get(file);
    if (p && !fresh) {
      const v = await p.catch(() => null);
      if (v && Date.now() - v.at < 30 * 60_000) return v.url;
    }
    p = this.resolve(file);
    this.cdn.set(file, p);
    return (await p).url;
  }

  /** Finds out where a file is kept before anybody asks for a part of it. */
  warm(file: string) { this.cdnUrl(file).catch(() => {}); }

  protected async range(file: string, start: number, end: number): Promise<Uint8Array> {
    const want = end - start;
    for (let attempt = 0; attempt < 3; attempt++) {
      const url = await this.cdnUrl(file, attempt > 0);
      try {
        const res = await fetchRetry(url, { range: `bytes=${start}-${end - 1}` });
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.length !== want) throw new Error(`${file}: asked for ${want} bytes, got ${buf.length}`);
        return buf;
      } catch (e) {
        if (attempt === 2) throw e;
      }
    }
    throw new Error(`${file}: unreachable`);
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

async function fetchRetry(url: string, headers: Record<string, string>, tries = 8, redirect: RequestRedirect = 'follow'): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    let wait = Math.min(1000 * 2 ** i, 30_000);
    try {
      const res = await fetch(url, { headers, redirect, signal: AbortSignal.timeout(120_000) });
      if (res.ok || (redirect === 'manual' && res.status >= 300 && res.status < 400)) return res;
      last = new Error(`${res.status} ${url.split('/resolve/')[1] ?? new URL(url).host}`);
      await res.body?.cancel();
      if (res.status < 500 && res.status !== 429) break;
      const after = Number(res.headers.get('retry-after'));
      if (after > 0) wait = Math.max(wait, Math.min(after, 300) * 1000);
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, wait + Math.random() * 500));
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
