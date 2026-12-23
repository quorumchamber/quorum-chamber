// The key a browser serves its seats with. The browser makes it and keeps it: page code can sign with it and can never
// read it. The notes a seat has collected are kept beside it, so a restart never loses money already earned.
import { b58encode } from './b58';

/**
 * `model`: which model this browser's seats are of. A key kept before there was a choice has none, and means the first.
 * `left`: the wallet whose seats were stopped here on purpose, until this browser serves again.
 */
export type Kept = { key: CryptoKey; address: string; raw: Uint8Array; wallet: string | null; model?: number; left?: string | null };
type Saved = Omit<Kept, 'address'>;

const asked = <T>(r: IDBRequest<T>) => new Promise<T>((done, fail) => { r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });

async function shelf<T>(mode: IDBTransactionMode, use: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const open = indexedDB.open('quorum', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('seat');
  const db = await asked(open);
  try {
    return await asked(use(db.transaction('seat', mode).objectStore('seat')));
  } finally {
    db.close();
  }
}

export const readNotes = (node: string) => shelf<string | undefined>('readonly', (s) => s.get(`notes:${node}`));
export const saveNotes = (node: string, notes: string) => shelf('readwrite', (s) => s.put(notes, `notes:${node}`));

export async function keptKey(): Promise<Kept | null> {
  const saved = await shelf<Saved | undefined>('readonly', (s) => s.get('key'));
  return saved ? { ...saved, address: b58encode(saved.raw) } : null;
}

/** This browser's key, made the first time it is asked for. */
export async function ownKey(): Promise<Kept> {
  const old = await keptKey();
  if (old) return old;
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  // Another tab may have made one in the meantime: the first to arrive stays.
  await shelf('readwrite', (s) => s.add({ key: pair.privateKey, raw, wallet: null } satisfies Saved, 'key')).catch(() => {});
  void navigator.storage?.persist?.();
  return (await keptKey())!;
}

/** Notes which wallet and model this browser serves, or that it serves none. */
export async function serveFor(wallet: string | null, model?: number): Promise<void> {
  const k = await keptKey();
  if (k) await shelf('readwrite', (s) => s.put({ key: k.key, raw: k.raw, wallet, model, left: wallet ? null : (k.wallet ?? k.left) } satisfies Saved, 'key'));
}

export const signWith = (k: Pick<Kept, 'key'>) => async (message: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', k.key, message as BufferSource));

/** Whether this browser can hold a seat at all: it has to make an Ed25519 key, keep it, and sign with what it kept. */
export async function canServe(): Promise<boolean> {
  try {
    if (!indexedDB || !WebSocket || !navigator.locks) return false;
    const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
    await shelf('readwrite', (s) => s.put(pair.privateKey, 'trial'));
    const back = await shelf<CryptoKey>('readwrite', (s) => s.get('trial'));
    await crypto.subtle.sign('Ed25519', back, new Uint8Array(1));
    return true;
  } catch {
    return false;
  }
}
