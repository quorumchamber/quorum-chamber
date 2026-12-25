// The live model inside Telegram. In a group it answers what follows /ask, in any other chat what somebody types after the
// bot's name, and in a chat of its own whatever it is told. The words appear in the message while the seats answer.
// It reads nothing else and keeps nothing: privacy mode stays on, so a group's other messages never get here.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readBody, type Out } from '../http.ts';
import { linkOf, LONGEST, MOST } from './again.ts';
import type { Turn } from './agent.ts';
import { plain } from './term.ts';
import { MOST as LINE, question as aboutYou, whole } from './which.ts';

const SITE = 'https://quorumchamber.com';
/** Each kind of chat gets an edit this often. A group takes twenty messages a minute from a bot and slows it down after that. */
const EVERY = { private: 1_200, group: 3_000, inline: 2_000 };
const WINDOW = 5 * 60_000, PER_PERSON = 6, PER_GROUP = 12;
/** An update older than this waited out a restart. Nobody is looking at that question any more. */
const STALE_S = 180;
/** A button's address may not be longer. Telegram doesn't say how long, and refuses the whole message when it is too long. */
const MOST_URL = 1_800;
const n = (v: number) => v.toLocaleString('en-US');

export const WANTS = ['message', 'inline_query', 'chosen_inline_result', 'my_chat_member'];
/** What Telegram sends along with every update, so nobody else can hand us one. */
export const secretOf = (token: string) => createHash('sha256').update(`quorum telegram ${token}`).digest('hex');

export type Yours = { seat: number; words: number; of: number };
export type TgRoom = {
  experts: number; layers: number; topK: number; model: string;
  /** Puts a question in line and gives back what takes it out again. Throws an error that says why not. */
  ask(q: { turns: Turn[]; most: number; temperature?: number; seed: string }, out: Out): () => void;
  /** The seat an answer called far more than usual, or null for a model nobody measured. */
  pick(calls: number[][]): Yours | null;
  held(): ReadonlySet<number> | null;
};
export type TgCount = { answers: number; seats: number; groups: number };

type Chat = { id: number; type: 'private' | 'group' | 'supergroup' | 'channel' };
type Message = { message_id: number; date: number; chat: Chat; from?: { id: number; is_bot: boolean }; text?: string; via_bot?: object; message_thread_id?: number; is_topic_message?: boolean; reply_to_message?: Message };
type Update = {
  update_id: number; message?: Message; inline_query?: { id: string; query: string };
  chosen_inline_result?: { result_id: string; from: { id: number }; inline_message_id?: string; query: string };
  my_chat_member?: { chat: Chat; old_chat_member: { status: string }; new_chat_member: { status: string } };
};
type Button = { text: string; url?: string; switch_inline_query_current_chat?: string };
const EXAMPLES = ['Why is the sky blue?', 'What is Solana, in two sentences?', 'Write a two line poem about a very old laptop.'];
type Look = { text: string; bold?: number; keys?: Button[][] };
type Place = { chat_id: number; message_id?: number; message_thread_id?: number; reply_parameters?: object } | { inline_message_id: string };

export class TgError extends Error {
  constructor(readonly code: number, readonly what: string, readonly wait = 0, readonly moved?: number) { super(`${code} ${what}`); }
}

/** A name, an address or a tag in what a stranger asked or a model said must not call anybody or lead anywhere. */
export const tame = (s: string) => plain(s).replace(/@(?=\w)/g, '@\u2060').replace(/:\/\//g, ':\u2060//').replace(/(?<=[\p{L}\p{N}-])\.(?=\p{L})/gu, '.\u2060');
const tidy = (s: string) => plain(s).replace(/\s+/g, ' ').trim();
const cut = (s: string, most: number) => (s.length > most ? `${s.slice(0, most - 1).replace(/[\ud800-\udbff]$/, '')}…` : s);

/** One message that grows. Only one request for it is ever under way, and what came in meanwhile goes out with the next. */
class Bubble {
  private want: Look | null = null;
  private shown = '';
  private working: Promise<void> | null = null;
  private at = 0;
  gone = false;
  constructor(private readonly call: Telegram['call'], private readonly place: Place, private readonly every: number, private readonly lost: () => void) {}

  say(look: Look) { this.want = look; this.working ??= this.work().finally(() => (this.working = null)); }
  /** The last thing it says, tried until it is there. */
  async end(look: Look) {
    await this.working;
    this.want = look;
    for (let i = 0; i < 4 && this.want && !this.gone; i++) await this.work(true);
  }

  private async work(last = false) {
    while (this.want && !this.gone) {
      const rest = this.at + this.every - Date.now();
      if (rest > 0) await new Promise((r) => setTimeout(r, rest));
      const look = this.want, body = { text: look.text, link_preview_options: { is_disabled: true }, ...(look.bold ? { entities: [{ type: 'bold', offset: 0, length: look.bold }] } : {}), ...(look.keys ? { reply_markup: { inline_keyboard: look.keys } } : {}) };
      this.want = null;
      if (JSON.stringify(body) === this.shown) return;
      this.at = Date.now();
      try {
        if ('inline_message_id' in this.place) await this.call('editMessageText', { ...this.place, ...body });
        else if (this.place.message_id === undefined) this.place.message_id = (await this.call<{ message_id: number }>('sendMessage', { ...this.place, ...body })).message_id;
        else await this.call('editMessageText', { chat_id: this.place.chat_id, message_id: this.place.message_id, ...body });
        this.shown = JSON.stringify(body);
      } catch (e) {
        const x = e as TgError, code = x.code ?? 0;
        if (/not modified/.test(x.what ?? '')) { this.shown = JSON.stringify(body); return; }
        if (x.moved && 'chat_id' in this.place) this.place.chat_id = x.moved;
        else if (code === 429 && x.wait <= 60) this.at = Date.now() + x.wait * 1000 - this.every;
        else if (code === 400 && /button|url|markup/i.test(x.what) && look.keys) look.keys = undefined;
        else if (code === 400 || code === 403 || code === 429) { this.gone = true; this.lost(); return; } // blocked, thrown out of the group, or the message was deleted
        this.want ??= look;
        if (!code || code >= 500) await new Promise((r) => setTimeout(r, Math.min(1_000, this.every)));
        if (last) return;
      }
    }
  }
}

export class Telegram {
  readonly count: TgCount;
  private readonly secret: Buffer;
  private readonly seen = new Set<number>();
  private readonly turns = new Map<string, number[]>();
  private readonly told = new Map<string, number>();
  private readonly asking = new Set<number>();
  private me = '';

  constructor(readonly o: { token: string; api?: string; room: TgRoom; before?: TgCount; every?: Partial<typeof EVERY> }) {
    this.secret = Buffer.from(secretOf(o.token));
    this.count = { answers: 0, seats: 0, groups: 0, ...o.before };
  }

  view() { return { ...this.count, now: this.asking.size, name: this.me || null }; }

  /** Calls Telegram. The token is part of the address, so an error never repeats the address. */
  readonly call = async <T,>(method: string, body: object): Promise<T> => {
    let r: { ok: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number; migrate_to_chat_id?: number } };
    try {
      r = await (await fetch(`${this.o.api ?? 'https://api.telegram.org'}/bot${this.o.token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })).json() as typeof r;
    } catch {
      throw new TgError(0, `${method} got no answer`);
    }
    if (!r.ok) throw new TgError(r.error_code ?? 500, r.description ?? method, r.parameters?.retry_after, r.parameters?.migrate_to_chat_id);
    return r.result as T;
  };

  /** Telegram's side of the door. It is told "got it" before anything is done, or it would send the same update again. */
  async take(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const given = Buffer.from(String(req.headers['x-telegram-bot-api-secret-token'] ?? ''));
    if (req.method !== 'POST' || given.length !== this.secret.length || !timingSafeEqual(given, this.secret)) return json(res, 404, { error: 'not found' });
    let u: Update;
    try { u = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8')); } catch { return json(res, 400, { error: 'not an update' }); }
    json(res, 200, {});
    if (this.seen.has(u.update_id)) return;
    this.seen.add(u.update_id);
    if (this.seen.size > 1_000) this.seen.delete(this.seen.values().next().value!);
    await this.update(u).catch((e: Error) => console.error('telegram:', e.message));
  }

  private async name() { return (this.me ||= (await this.call<{ username: string }>('getMe', {})).username); }

  private async update(u: Update) {
    if (u.message) return this.message(u.message);
    if (u.inline_query) return this.offer(u.inline_query);
    if (u.chosen_inline_result) return this.chosen(u.chosen_inline_result);
    if (u.my_chat_member) return this.moved(u.my_chat_member);
  }

  private async message(m: Message) {
    const text = m.text ?? '', own = m.chat.type === 'private';
    if (!text || !m.from || m.from.is_bot || m.via_bot || m.chat.type === 'channel' || Date.now() / 1000 - m.date > STALE_S) return;
    const cmd = /^\/([a-z_]{1,32})(?:@(\w+))?(?:\s+|$)([\s\S]*)$/i.exec(text);
    if (cmd?.[2] && cmd[2].toLowerCase() !== (await this.name()).toLowerCase()) return;
    const place = { chat_id: m.chat.id, ...(m.is_topic_message ? { message_thread_id: m.message_thread_id } : {}), ...(own ? {} : { reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } }) };
    const what = cmd?.[1].toLowerCase(), rest = tidy(cmd ? cmd[3] : text), kind = own ? 'private' as const : 'group' as const, who = { person: m.from.id, group: own ? null : m.chat.id };
    if (what === 'which') return rest ? this.which(cut(rest, LINE), place, kind, who) : void await this.call('sendMessage', { ...place, text: 'Write one line about yourself after it, like /which I bake bread at dawn' });
    if (what === 'ask' || (!cmd && own)) {
      const about = tidy(m.reply_to_message?.text ?? '');
      const q = !own && about ? `"${cut(about, LONGEST - 160)}" ${cut(rest || 'What do you say to that?', 140)}` : cut(rest, LONGEST);
      return q ? this.ask(q, place, kind, who) : void await this.call('sendMessage', { ...place, text: 'Write your question after it, like /ask why is the sky blue' });
    }
    if (what === 'start' || what === 'help') return this.hello(place, own);
  }

  private async hello(place: object, own: boolean) {
    const me = await this.name(), r = this.o.room, seats = n(r.experts * r.layers);
    await this.call('sendMessage', {
      ...place, link_preview_options: { is_disabled: true },
      text: own
        ? `Ask me anything, and an open AI model answers right here.\n\nThe model is cut into ${seats} experts, and what each of them knows is pinned on Solana. Under every answer there's a button that makes the model write it again, so you can see for yourself that it really ran.\n\nIn a group, write /ask before your question. In any other chat, type @${me} and then your question.\n\nIt's a small model, so don't lean on it for facts.`
        : `Write /ask and a question, and an open AI model answers right here. Reply to somebody's message with /ask and it has a go at that one.\n\nOr find out which of its ${seats} experts is yours: /which and one line about yourself.\n\nI only get to see messages that begin with one of those two.`,
      reply_markup: { inline_keyboard: [own ? [{ text: 'Add me to a group', url: `https://t.me/${me}?startgroup=hi` }, { text: 'Ask in another chat', switch_inline_query: '' }] : [{ text: 'Watch it think', url: `${SITE}/live/` }]] },
    });
  }

  private async moved(m: NonNullable<Update['my_chat_member']>) {
    if (m.chat.type !== 'group' && m.chat.type !== 'supergroup') return;
    const inside = (s: string) => ['member', 'administrator', 'restricted'].includes(s), was = inside(m.old_chat_member.status), is = inside(m.new_chat_member.status);
    if (is === was) return;
    this.count.groups = Math.max(0, this.count.groups + (is ? 1 : -1));
    if (is) await this.hello({ chat_id: m.chat.id }, false);
  }

  /** While somebody types after the bot's name. The model isn't asked yet: that waits until they send it. */
  private async offer(q: { id: string; query: string }) {
    const typed = tidy(q.query);
    const one = (id: string, text: string, under: string) => ({ type: 'article', id, title: text, description: under, input_message_content: { message_text: `${tame(text)}\n\n…`, entities: [{ type: 'bold', offset: 0, length: tame(text).length }], link_preview_options: { is_disabled: true } }, reply_markup: { inline_keyboard: [[{ text: 'Watch it think', url: `${SITE}/live/` }]] } });
    await this.call('answerInlineQuery', { inline_query_id: q.id, cache_time: 300, results: typed ? [one('q', typed, 'Send it, and an open model answers in this chat')] : EXAMPLES.map((s, i) => one(`s${i}`, s, 'Or type a question of your own')) }).catch((e: TgError) => { if (e.code !== 400) throw e; }); // the person typed on before we answered
  }

  private async chosen(c: NonNullable<Update['chosen_inline_result']>) {
    if (!c.inline_message_id) return;
    const q = c.result_id === 'q' ? tidy(c.query) : EXAMPLES[Number(c.result_id.slice(1))];
    if (q) await this.ask(q, { inline_message_id: c.inline_message_id }, 'inline', { person: c.from.id, group: null });
  }

  /** Why somebody has to wait, or null. It is said once and then no more until the window is over: a limit shouldn't be a way to make the bot talk. */
  private limit(who: { person: number; group: number | null }): string | null {
    const now = Date.now();
    for (const [k, at] of this.turns) if (at.at(-1)! < now - WINDOW) { this.turns.delete(k); this.told.delete(k); }
    const over = (k: string, most: number) => { const at = (this.turns.get(k) ?? []).filter((t) => t > now - WINDOW); this.turns.set(k, at); return at.length >= most; };
    const p = `p${who.person}`, g = `g${who.group}`;
    if (this.asking.has(who.person)) return this.once(`a${p}`, 'One at a time, please. Your last question is still being answered.');
    if (over(p, PER_PERSON)) return this.once(p, 'That was six questions in five minutes. Give the others a turn and ask me again in a bit.');
    if (who.group !== null && over(g, PER_GROUP)) return this.once(g, 'This group has had twelve answers in five minutes, so I need a short break.');
    this.turns.get(p)!.push(now);
    if (who.group !== null) this.turns.get(g)!.push(now);
    this.told.delete(`a${p}`);
    return null;
  }
  private once(k: string, why: string) { if (this.told.has(k)) return ''; this.told.set(k, Date.now()); return why; }

  private ask(q: string, place: Place, kind: keyof typeof EVERY, who: { person: number; group: number | null }) {
    const seed = randomBytes(9).toString('base64url'), top = kind === 'inline' ? tame(q) : '', head = top ? `${top}\n\n` : '';
    return this.answer({ turns: [{ role: 'user', content: q }], most: MOST, seed }, place, kind, who, (text) => ({ text: `${head}${text}`, bold: top.length }), (a) => {
      this.count.answers++;
      const words = a.text.split(/\s+/).filter(Boolean), link = linkOf({ q, seed, max: MOST, print: a.print, words }), calls = a.calls.reduce((k, w) => k + w.length, 0), used = new Set(a.calls.flat()).size, yours = this.o.room.pick(a.calls);
      if (!words.length) return { text: `${head}It read that and chose to say nothing. Ask it something else.`, bold: top.length };
      const url = link && `${SITE}${link}`;
      const first: Button[] = [...(url && url.length <= MOST_URL ? [{ text: 'Run it again', url }] : []), { text: 'Ask your own', switch_inline_query_current_chat: '' }];
      return {
        text: `${head}${tame(a.stopped ? a.text : whole(a.text)).trim()}\n\n${n(calls)} calls to ${n(used)} of its ${n(this.o.room.experts * this.o.room.layers)} experts, ${(a.ms / 1000).toFixed(1)} seconds.${yours ? ` Seat ${n(yours.seat)} worked on this far more than it usually does.` : ''}`,
        bold: top.length, keys: [first, ...(yours ? [[{ text: `Hold seat ${n(yours.seat)}`, url: `${SITE}/seat/?seat=${yours.seat}#claim` }]] : [])],
      };
    });
  }

  private which(line: string, place: Place, kind: keyof typeof EVERY, who: { person: number; group: number | null }) {
    return this.answer({ turns: aboutYou(line), most: 60, temperature: 0, seed: 'which' }, place, kind, who, (text) => ({ text }), (a) => {
      const yours = this.o.room.pick(a.calls), said = tame(whole(a.text));
      if (!yours || !said) return { text: 'The model had nothing to say to that. Try a longer line.' };
      this.count.seats++;
      const held = this.o.room.held(), seat = n(yours.seat);
      return {
        text: `You're seat ${seat}.\n\n${said}\n\nOut of ${n(this.o.room.experts * this.o.room.layers)} experts, that's the one the model called far more than usual while it wrote about you.${held ? (held.has(yours.seat) ? ' It has a holder.' : ' Nobody holds it yet.') : ''}`,
        bold: `You're seat ${seat}.`.length, keys: [[{ text: `Hold seat ${seat}`, url: `${SITE}/seat/?seat=${yours.seat}#claim` }, { text: 'See if we match', url: `${SITE}/which/${yours.seat}/` }]],
      };
    });
  }

  private async answer(q: Parameters<TgRoom['ask']>[0], place: Place, kind: keyof typeof EVERY, who: { person: number; group: number | null }, soFar: (text: string) => Look, done: (a: { text: string; calls: number[][]; print: string; ms: number; stopped: boolean }) => Look) {
    let leave = () => {};
    const b = new Bubble(this.call, place, this.o.every?.[kind] ?? EVERY[kind], () => leave());
    // A message sent through the bot from another chat is already there and waits for its answer, so it is always told.
    const no = this.limit(who), why = no === '' && kind === 'inline' ? 'That was a lot of questions at once. Ask me again in a few minutes.' : no;
    if (why !== null) return why ? b.end(soFar(why)) : undefined;
    this.asking.add(who.person);
    try {
      if ('chat_id' in place) void this.call('sendChatAction', { chat_id: place.chat_id, action: 'typing', ...(place.message_thread_id ? { message_thread_id: place.message_thread_id } : {}) }).catch(() => {});
      const calls: number[][] = [];
      let text = '', wrong = '', end: { fingerprint: string; ms: number; stopped: boolean } | null = null;
      await new Promise<void>((ok) => {
        leave = this.o.room.ask(q, {
          event: (name, data) => {
            const d = data as any;
            if (name === 'queue' && d.position > 0) b.say(soFar(d.position === 1 ? 'One answer ahead of this one…' : `${d.position} answers ahead of this one…`));
            if (name === 'token') {
              text += d.text;
              calls.push((d.e as number[][]).flatMap((x, l) => x.map((e) => l * this.o.room.experts + e)));
              if (text.trim().length > 12) b.say(soFar(`${tame(text).trim()} …`));
            }
            if (name === 'done') end = d;
            if (name === 'error') wrong = String(d.message);
          },
          end: ok,
        });
        const quit = leave;
        leave = () => { quit(); ok(); };
        if (b.gone) leave();
      });
      const got = end as { fingerprint: string; ms: number; stopped: boolean } | null;
      if (b.gone) return;
      await b.end(got ? done({ text, calls, print: got.fingerprint, ms: got.ms, stopped: got.stopped }) : soFar(wrong ? 'That answer stopped before its end. Please ask again.' : 'I lost my place there. Please ask again.'));
    } catch (e) {
      if (e instanceof TgError) throw e;
      await b.end(soFar(/loading|waiting|proving|not_ready/.test((e as Error).message) ? 'The model is still waking up. Ask again in a minute.' : /tokens/.test((e as Error).message) ? 'That one is too long for me. Try a shorter question.' : 'Everybody is asking at once. Try again in a minute.'));
    } finally {
      this.asking.delete(who.person);
    }
  }
}
