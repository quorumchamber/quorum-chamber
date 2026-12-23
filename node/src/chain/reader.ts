// Everything a seat or a user's machine reads from chain, behind short caches: a busy seat answers thousands of calls a
// minute and must not ask the RPC about the same tab each time.
import { PublicKey, type Connection } from '@solana/web3.js';
import {
  ACCOUNT, NODE_MODEL_OFFSET, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, decodeConfig, decodeModel, decodeNode, decodeSlip, decodeTab, pda, programId,
  type ConfigAccount, type ModelAccount, type NodeAccount, type SlipAccount, type TabAccount,
} from './program.ts';
import bs58 from 'bs58';

type Entry<T> = { at: number; value: T };

export type ReaderLimits = {
  /** How long the program config and a model are kept. They change only when the admin changes them. */
  slowTtlMs?: number;
  /** Most RPC requests in any minute. Past it, reads that are not cached fail fast instead of spending the RPC. */
  budgetPerMin?: number;
};

export class RpcBudgetError extends Error {
  constructor(cap: number) {
    super(`RPC budget of ${cap} requests a minute is spent`);
  }
}

/** Removes the key part of an RPC address (Alchemy, Helius and similar put it in the path or the query). */
export const maskRpc = (text: string) => text.replace(/(\/v2\/|api[-_]?key=)[^&/\s)"']+/gi, '$1***');

export class ChainReader {
  private cache = new Map<string, Entry<unknown>>();
  private loading = new Map<string, Promise<unknown>>();
  private minute = { start: 0, used: 0 };
  rpcCalls = 0;
  refused = 0;

  constructor(readonly conn: Connection, readonly pid: PublicKey = programId(), readonly ttlMs = 30_000, readonly limits: ReaderLimits = {}) {}

  /** One request per key at a time: callers that miss together wait on the same answer. */
  private async cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key) as Entry<T> | undefined;
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const pending = this.loading.get(key) as Promise<T> | undefined;
    if (pending) return pending;
    this.spend();
    this.rpcCalls++;
    const p: Promise<T> = load()
      .then((value) => {
        if (this.loading.get(key) === p) this.cache.set(key, { at: Date.now(), value });
        return value;
      })
      .finally(() => {
        if (this.loading.get(key) === p) this.loading.delete(key);
      });
    this.loading.set(key, p);
    return p;
  }

  private spend() {
    const cap = this.limits.budgetPerMin;
    if (!cap) return;
    const now = Date.now();
    if (now - this.minute.start >= 60_000) this.minute = { start: now, used: 0 };
    if (this.minute.used >= cap) {
      this.refused++;
      throw new RpcBudgetError(cap);
    }
    this.minute.used++;
  }

  forget(prefix = '') {
    for (const k of [...this.cache.keys()]) if (k.startsWith(prefix)) this.cache.delete(k);
    for (const k of [...this.loading.keys()]) if (k.startsWith(prefix)) this.loading.delete(k);
  }

  private get slowTtl() {
    return this.limits.slowTtlMs ?? 5 * 60_000;
  }

  config(): Promise<ConfigAccount> {
    return this.cached('config', this.slowTtl, async () => {
      const a = await this.conn.getAccountInfo(pda.config(this.pid));
      if (!a) throw new Error('the Quorum program is not initialized on this cluster');
      return decodeConfig(a.data);
    });
  }

  model(id: number): Promise<ModelAccount> {
    return this.cached(`model:${id}`, this.slowTtl, async () => {
      const a = await this.conn.getAccountInfo(pda.model(id, this.pid));
      if (!a) throw new Error(`model ${id} is not listed`);
      return decodeModel(a.data);
    });
  }

  tab(tab: PublicKey): Promise<TabAccount | null> {
    return this.cached(`tab:${tab.toBase58()}`, this.ttlMs, async () => {
      const a = await this.conn.getAccountInfo(tab);
      return a && a.owner.equals(this.pid) ? decodeTab(a.data) : null;
    });
  }

  slip(tab: PublicKey, node: PublicKey, sessionKey: PublicKey): Promise<SlipAccount | null> {
    return this.cached(`slip:${tab.toBase58()}:${node.toBase58()}:${sessionKey.toBase58()}`, 5_000, async () => {
      const a = await this.conn.getAccountInfo(pda.slip(tab, node, sessionKey, this.pid));
      return a ? decodeSlip(a.data) : null;
    });
  }

  /** What a tab has paid each of these nodes, in one RPC call per hundred. A node that never cashed in reads as zero. */
  async cashed(tab: PublicKey, nodes: PublicKey[], sessionKey: PublicKey): Promise<bigint[]> {
    const out: bigint[] = [];
    for (let i = 0; i < nodes.length; i += 100) {
      const some = nodes.slice(i, i + 100);
      out.push(...await this.cached(`cashed:${tab.toBase58()}:${some.map((n) => n.toBase58()).join(',')}`, this.ttlMs, async () =>
        (await this.conn.getMultipleAccountsInfo(some.map((n) => pda.slip(tab, n, sessionKey, this.pid)))).map((a) => (a ? decodeSlip(a.data).redeemed : 0n))));
    }
    return out;
  }

  /** The program that owns a mint. The network token may launch as a classic SPL token or as Token-2022, and the
   * wallet's associated account address depends on which. Read once: a mint never changes program. */
  tokenProgram(mint: PublicKey): Promise<PublicKey> {
    return this.cached(`tp:${mint.toBase58()}`, Number.POSITIVE_INFINITY, async () => {
      const a = await this.conn.getAccountInfo(mint);
      if (!a) throw new Error(`mint ${mint.toBase58()} does not exist`);
      if (!a.owner.equals(TOKEN_PROGRAM) && !a.owner.equals(TOKEN_2022_PROGRAM)) throw new Error(`${mint.toBase58()} is not a token mint`);
      return a.owner;
    });
  }

  /** A wallet's associated token account for a mint, under the mint's own token program. */
  async ata(owner: PublicKey, mint: PublicKey): Promise<PublicKey> {
    return pda.ata(owner, mint, await this.tokenProgram(mint));
  }

  /** Token balances of many wallets for one mint, in one RPC call. Missing accounts read as zero. */
  async balances(owners: PublicKey[], mint: PublicKey): Promise<bigint[]> {
    if (owners.length === 0) return [];
    const key = `bal:${mint.toBase58()}:${owners.map((o) => o.toBase58()).join(',')}`;
    const program = await this.tokenProgram(mint);
    return this.cached(key, this.ttlMs, async () => {
      const out: bigint[] = [];
      for (let i = 0; i < owners.length; i += 100) {
        const infos = await this.conn.getMultipleAccountsInfo(owners.slice(i, i + 100).map((o) => pda.ata(o, mint, program)));
        for (const a of infos) out.push(a && a.data.length >= 72 ? a.data.readBigUInt64LE(64) : 0n);
      }
      return out;
    });
  }

  async holding(owner: PublicKey): Promise<bigint | null> {
    const cfg = await this.config();
    if (cfg.seatMint.equals(PublicKey.default)) return null;
    return (await this.balances([owner], cfg.seatMint))[0];
  }

  /** Every node listed for a model. */
  nodes(modelId: number): Promise<{ address: PublicKey; node: NodeAccount }[]> {
    const model = pda.model(modelId, this.pid);
    return this.cached(`nodes:${modelId}`, this.ttlMs, async () => {
      const accts = await this.conn.getProgramAccounts(this.pid, {
        filters: [{ memcmp: { offset: 0, bytes: bs58.encode(ACCOUNT.Node) } }, { memcmp: { offset: NODE_MODEL_OFFSET, bytes: model.toBase58() } }],
      });
      return accts.map((a) => ({ address: a.pubkey, node: decodeNode(a.account.data) }));
    });
  }
}
