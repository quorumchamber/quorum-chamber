// What the floor counted before it was started again. It keeps nothing on disk, so its totals are saved from /v1/status right
// before a new version goes out (devtools/history.ts) and it goes on from them.
import { readFileSync } from 'node:fs';
import type { Cells } from './crowd.ts';
import { seatCount, type MoeConfig } from './moe.ts';
import type { Kept } from './mural.ts';
import type { Paces } from './pace.ts';
import type { RoomsCount } from './rooms.ts';
import type { TgCount } from './telegram.ts';
import type { TillCount } from './till.ts';

export type Served = { chats: number; tokens: number; ms: number; reusedTokens: number; passes: number; tried: number; right: number };
/** The most chats people had going at the same moment, and when that was. */
export type Crowded = { most: number; at: string | null };
export type History = {
  model: string;
  /** When the counting began, and when these totals were read. */
  since: string;
  read: string;
  seatCalls: number[];
  checked: number;
  identical: number;
  served: Served;
  /** Guests who answered at least once, and what they answered. */
  guests?: { sat: number; answered: number; same: number; most?: { people: number; seats: number }; book?: Kept };
  /** Who answered which of the 600 experts behind a word (crowd.ts). */
  crowd?: Cells;
  /** How long visitors' computers took for the calls of one word (pace.ts). */
  pace?: Paces;
  asking?: Crowded;
  /** Conversations shared by a link. */
  shared?: RoomsCount;
  /** Answers sold (till.ts). */
  till?: TillCount;
  /** Answers given inside Telegram (telegram.ts). */
  telegram?: TgCount;
  /** The second look: answers asked for and found the same, and how many calls each holder's machine was signed for, by node, on that tab. */
  second?: { tab: string; asked: number; same: number; calls: Record<string, string>; /** Micro USDC earned on that day (days since 1970, UTC). */ today?: { day: number; micro: string } };
};

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Null when there is no such file, or it is about another model or doesn't add up: the floor then counts from nothing. */
export function readHistory(path: string, c: MoeConfig): History | null {
  try {
    const h = JSON.parse(readFileSync(path, 'utf8')) as History;
    const fits = h.model === c.name && h.seatCalls.length === seatCount(c) && h.seatCalls.every(whole) && whole(h.checked) && whole(h.identical) && h.identical <= h.checked && !Number.isNaN(Date.parse(h.since)) && Object.values(h.served).every(whole) && (!h.guests || ([h.guests.sat, h.guests.answered, h.guests.same, h.guests.most?.people ?? 0, h.guests.most?.seats ?? 0].every(whole) && h.guests.same <= h.guests.answered));
    return fits ? h : null;
  } catch {
    return null;
  }
}

type Counted = { model: { name: string }; upSecs: number; since?: string; audit: { checked: number; identical: number }; served: Served; seatCalls: { calls: number[] }; guests?: Omit<NonNullable<History['guests']>, 'book'> | null; asking?: Crowded; shared?: RoomsCount; till?: TillCount | null; telegram?: TgCount | null; second: { tab: string; asked: number; same: number; todayMicro?: string } | null };
type Seated = { holders: { node: string; calls: string }[] } | null;

/** The totals of a running floor, from what it says about itself. */
export function historyOf(s: Counted, who: Seated, now = Date.now(), book: Kept | null = null): History {
  return {
    model: s.model.name, since: s.since ?? new Date(now - s.upSecs * 1000).toISOString(), read: new Date(now).toISOString(),
    seatCalls: s.seatCalls.calls, checked: s.audit.checked, identical: s.audit.identical, served: s.served,
    ...(s.asking?.most ? { asking: { most: s.asking.most, at: s.asking.at } } : {}),
    ...(s.shared?.asked || s.shared?.most ? { shared: { asked: s.shared.asked, most: s.shared.most } } : {}),
    ...(s.till ? { till: { answers: s.till.answers, micro: s.till.micro, toSeatsMicro: s.till.toSeatsMicro, last: s.till.last } } : {}),
    ...(s.telegram ? { telegram: { answers: s.telegram.answers, seats: s.telegram.seats, groups: s.telegram.groups } } : {}),
    ...(s.guests ? { guests: { sat: s.guests.sat, answered: s.guests.answered, same: s.guests.same, ...(s.guests.most ? { most: s.guests.most } : {}), ...(book ? { book } : {}) } } : {}),
    ...(s.second ? { second: { tab: s.second.tab, asked: s.second.asked, same: s.second.same, calls: Object.fromEntries((who?.holders ?? []).filter((h) => h.calls !== '0').map((h) => [h.node, h.calls])),
      ...(s.second.todayMicro ? { today: { day: Math.floor(now / 86_400_000), micro: s.second.todayMicro } } : {}) } } : {}),
  };
}
