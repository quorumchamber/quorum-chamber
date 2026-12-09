// Everything a seat or a user's machine reads from chain, behind short caches: a busy seat answers thousands of calls a
// minute and must not ask the RPC about the same tab each time.
import { PublicKey, type Connection } from '@solana/web3.js';
import {
  ACCOUNT, NODE_MODEL_OFFSET, decodeConfig, decodeModel, decodeNode, decodeSlip, decodeTab, pda, programId,
  type ConfigAccount, type ModelAccount, type NodeAccount, type SlipAccount, type TabAccount,
} from './program.ts';
import bs58 from 'bs58';

type Entry<T> = { at: number; value: T };

export class ChainReader {
  private cache = new Map<string, Entry<unknown>>();
  rpcCalls = 0;

  constructor(readonly conn: Connection, readonly pid: PublicKey = programId(), readonly ttlMs = 30_000) {}

  private async cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key) as Entry<T> | undefined;
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    this.rpcCalls++;
    const value = await load();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  forget(prefix = '') {
    for (const k of [...this.cache.keys()]) if (k.startsWith(prefix)) this.cache.delete(k);
  }

  config(): Promise<ConfigAccount> {
    return this.cached('config', this.ttlMs, async () => {
      const a = await this.conn.getAccountInfo(pda.config(this.pid));
      if (!a) throw new Error('the Quorum program is not initialized on this cluster');
      return decodeConfig(a.data);
    });
  }

  model(id: number): Promise<ModelAccount> {
    return this.cached(`model:${id}`, this.ttlMs, async () => {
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

  slip(tab: PublicKey, node: PublicKey): Promise<SlipAccount | null> {
    return this.cached(`slip:${tab.toBase58()}:${node.toBase58()}`, 5_000, async () => {
      const a = await this.conn.getAccountInfo(pda.slip(tab, node, this.pid));
      return a ? decodeSlip(a.data) : null;
    });
  }

  /** Token balances of many wallets for one mint, in one RPC call. Missing accounts read as zero. */
  async balances(owners: PublicKey[], mint: PublicKey): Promise<bigint[]> {
    if (owners.length === 0) return [];
    const key = `bal:${mint.toBase58()}:${owners.map((o) => o.toBase58()).join(',')}`;
    return this.cached(key, this.ttlMs, async () => {
      const out: bigint[] = [];
      for (let i = 0; i < owners.length; i += 100) {
        const infos = await this.conn.getMultipleAccountsInfo(owners.slice(i, i + 100).map((o) => pda.ata(o, mint)));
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
