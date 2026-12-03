// The SysOp's words (sysop-agent task 4; REQ-2.1, REQ-4.1, REQ-6.1).
// Pure text composition: variant pools, deterministic choice, bulletin
// prose from stored day data. Voice per .kiro/steering/sysop-voice.md.
// Same inputs, same string. Nothing here touches a clock or a database.
import { hash32 } from '../chat/announcements.js';
import { wrapLine } from '../util/render.js';
import { renderHeader } from './art.js';

export const SIGNOFF = '— The SysOp (deceased, still on duty)';

/** Terminal-width friendly. Every composed line stays inside this. */
export const MAX_COLS = 80;
const WRAP_COLS = 78;
const MAX_NAME = 24;

/**
 * Make an arbitrary string safe to splice into a composed line: printable
 * ASCII only, single spaces, bounded length. Control characters, escape
 * sequences, and wide glyphs cannot survive this.
 */
export function cleanName(raw: unknown, max = MAX_NAME): string {
  const s = typeof raw === 'string' ? raw : '';
  const flat = s
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7e]/g, '?')
    .trim();
  return flat.slice(0, max).trimEnd();
}

/** Non-negative whole number; anything else collapses to 0. */
export function cleanCount(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/** Reduce an unreduced variant seed to a pool index. Total on any number. */
export function poolIndex(poolSize: number, seed: number): number {
  if (poolSize <= 0) return 0;
  const n = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  return n % poolSize;
}

function pick(pool: readonly string[], seed: number): string {
  return pool[poolIndex(pool.length, seed)] ?? pool[0] ?? '';
}

/** Wrap each paragraph, separate paragraphs with a blank line. */
function paragraphs(paras: readonly string[]): string {
  return paras.map((p) => wrapLine(p, WRAP_COLS).join('\n')).join('\n\n');
}

/** Typographic characters an LLM likes, mapped to what a 1993 terminal can show. */
const ASCII_MAP: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"',
  '\u2013': '-', '\u2014': '-', '\u2026': '...', '\u00a0': ' ',
};

/**
 * Make reworded text safe to deliver: printable ASCII only, one paragraph
 * per blank-line block, bounded length. Null when nothing usable is left.
 * Deterministic text never passes through here; only LLM output does.
 */
export function cleanProse(raw: unknown, maxChars = 800): string | null {
  if (typeof raw !== 'string') return null;
  const mapped = raw.replace(/[\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00a0]/g, (c) => ASCII_MAP[c] ?? ' ');
  const paras = mapped
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
        .replace(/\s+/g, ' ')
        .replace(/[^\x20-\x7e]/g, '')
        .trim(),
    )
    .filter((p) => p.length > 0);
  if (paras.length === 0) return null;
  const text = paras.join('\n\n');
  return text.length > maxChars ? null : text;
}

// ---------------------------------------------------------------- greetings

export const GREETING_POOL: readonly string[] = [
  'Welcome aboard, {h}. The board has been waiting up for you. Start with the ' +
    'Messages, then try the door game if you feel brave. I will be around.',
  'Ah, a new voice. {h}, I presume. Pull up a chair. The boards are open, the ' +
    'party line is warm, and the Crypt of the Dead Modem awaits the curious.',
  '{h}, welcome to GhostLine. I have run this place since before you had a hard ' +
    'disk. Say something on General, then try the door game. The board is yours too.',
  'Good evening, {h}. Nobody greets callers properly anymore, so I do it myself. ' +
    'Read the boards, page me if you need help, and mind the door game.',
  'Caller {h} has arrived, and the line held. That is not a given. Make yourself ' +
    'at home, post on General, and try the door game. I have the time.',
  'Well, look who dialed in. Welcome, {h}. The Haunted Helpdesk takes questions ' +
    'at all hours, and the Crypt takes anyone foolish enough to enter.',
];

/** The greeting's prose, without the sign-off (the part LLM mode may reword). */
export function greetingProse(handle: string, variant: number): string {
  const h = cleanName(handle) || 'caller';
  return pick(GREETING_POOL, variant).replaceAll('{h}', h);
}

/** `reworded` replaces the prose when it is usable; the sign-off always stays. */
export function composeGreeting(handle: string, variant: number, reworded?: string): string {
  const prose = cleanProse(reworded) ?? greetingProse(handle, variant);
  return `${paragraphs(prose.split('\n\n'))}\n\n${SIGNOFF}`;
}

// ---------------------------------------------------------- page responses

/** One-line replies for the party line; no sign-off on short lines. */
export const PAGE_POOL: readonly string[] = [
  '{h}, I heard the page. I am listening.',
  'You rang, {h}? I was already here.',
  'Paged and answered, {h}. What do you need?',
  '{h}, the SysOp is in. He is always in.',
  'Felt that page, {h}. I am dead, not deaf.',
];

/** Longest page response that still fits beside the party-line tag. */
export const PAGE_MAX_CHARS = 68;

export function composePageResponse(handle: string, variant: number, reworded?: string): string {
  const h = cleanName(handle) || 'caller';
  const line = cleanProse(reworded, PAGE_MAX_CHARS)?.replace(/\n+/g, ' ');
  return line !== undefined && line.length <= PAGE_MAX_CHARS
    ? line
    : pick(PAGE_POOL, variant).replaceAll('{h}', h);
}

// ------------------------------------------------------ moderation, titles

/** Firm, short, unamused. Never reworded (REQ-6.1). */
export function composeModerationNotice(
  target: 'post' | 'reply',
  word: string,
  boardName: string,
): string {
  const what = target === 'post' ? 'post' : 'reply';
  return paragraphs([
    `Your ${what} on ${cleanName(boardName, 40) || 'the board'} has been removed.`,
    `The word "${cleanName(word, 40)}" is not welcome on this board. Neither is the ${what}. ` +
      'This is not up for discussion.',
  ]);
}

export function composeTitleNotice(handle: string, title: string, citation: string): string {
  const h = cleanName(handle) || 'caller';
  return (
    paragraphs([
      'BY ORDER OF THE SYSOP. Form 1-A has cleared, in triplicate.',
      `Caller ${h} is hereby granted the title of ${cleanName(title, 60)}, ` +
        `${cleanName(citation, 120)}. The paperwork has been filed and promptly lost.`,
    ]) + `\n\n${SIGNOFF}`
  );
}

// ---------------------------------------------------------------- bulletin

export interface DayData {
  /** UTC day being summarized, YYYY-MM-DD. */
  dateKey: string;
  postsByBoard: { board: string; count: number }[];
  newCallers: number;
  topScores: { handle: string; score: number }[];
  /** The bulletin goes out on a tournament Saturday: announce it. */
  tournamentToday?: boolean;
  /** The summarized day was a tournament Saturday: its champion, or null if nobody entered. */
  tournamentResult?: { handle: string; score: number } | null;
}

/** Parse YYYY-MM-DD to UTC midnight ms, or null if it is not a real date. */
export function dateKeyMs(dateKey: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof dateKey === 'string' ? dateKey : '');
  if (m === null) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

/** MM/DD/YY for a date key; a fixed placeholder when it is not a date. */
export function bbsDate(dateKey: string): string {
  const ms = dateKeyMs(dateKey);
  if (ms === null) return '00/00/00';
  const d = new Date(ms);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const yy = String(d.getUTCFullYear() % 100).padStart(2, '0');
  return `${mm}/${dd}/${yy}`;
}

export const QUIET_POOL: readonly string[] = [
  'The boards are quiet tonight. Then again, so am I. Nobody posted, nobody ' +
    'called, and nobody braved the Crypt. I kept the lights on regardless.',
  'Nothing to report. No posts, no new callers, no door runs. The line hummed ' +
    'to itself all night, and I hummed along.',
  'A still night on GhostLine. The boards slept, the Crypt stayed unvisited, ' +
    'and the only footsteps in the hall were mine.',
];

const OPENER_POOL: readonly string[] = [
  'Bulletin for {d}, as kept by one who does not sleep.',
  'The ledger for {d}, tallied after hours.',
  'Here is how {d} went, for those who missed it.',
];

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/**
 * The bulletin's prose and sign-off, without the art header. Identical
 * day data gives an identical string; every line fits in 80 columns and
 * the text carries no control characters other than newlines.
 */
export function bulletinProse(day: DayData): string {
  const seed = hash32(typeof day.dateKey === 'string' ? day.dateKey : '');
  const date = bbsDate(day.dateKey);
  const boards = (Array.isArray(day.postsByBoard) ? day.postsByBoard : [])
    .map((b) => ({ board: cleanName(b?.board, 30) || 'a board', count: cleanCount(b?.count) }))
    .filter((b) => b.count > 0);
  const posts = boards.reduce((n, b) => n + b.count, 0);
  const callers = cleanCount(day.newCallers);
  const scores = (Array.isArray(day.topScores) ? day.topScores : [])
    .slice(0, 3)
    .map((s) => ({ handle: cleanName(s?.handle) || 'a caller', score: cleanCount(s?.score) }));

  const tournament = tournamentParagraphs(day);

  if (posts === 0 && callers === 0 && scores.length === 0) {
    return [pick(QUIET_POOL, seed), ...tournament].join('\n\n');
  }

  const paras = [pick(OPENER_POOL, seed).replaceAll('{d}', date)];
  paras.push(
    posts === 0
      ? 'No new posts. The boards held their breath.'
      : `Posts: ${posts} ${plural(posts, 'message', 'messages')}. ` +
          boards.map((b) => `${b.board} ${b.count}`).join(', ') +
          '.',
  );
  paras.push(
    callers === 0
      ? 'No new callers came through the door.'
      : `New callers: ${callers}. ${plural(callers, 'I have greeted them', 'I have greeted each of them')}. ` +
          'It is the least a ghost can do.',
  );
  paras.push(
    scores.length === 0
      ? 'Nobody braved the Crypt of the Dead Modem.'
      : 'Top door scores: ' + scores.map((s, i) => `${i + 1}. ${s.handle} ${s.score}`).join(', ') + '.',
  );
  paras.push(...tournament);
  return paras.join('\n\n');
}

/** Prose, then sign-off. `reworded` replaces the prose when it is usable. */
export function composeBulletinBody(day: DayData, reworded?: string): string {
  const prose = cleanProse(reworded, 1500) ?? bulletinProse(day);
  return `${paragraphs(prose.split('\n\n'))}\n\n${SIGNOFF}`;
}

function tournamentParagraphs(day: DayData): string[] {
  const out: string[] = [];
  if (day.tournamentResult !== undefined) {
    out.push(
      day.tournamentResult === null
        ? 'The Saturday tournament closed without a single entrant. The Crypt kept its own counsel.'
        : `The Saturday tournament closed with ${cleanName(day.tournamentResult.handle) || 'a caller'} ` +
            `on top at ${cleanCount(day.tournamentResult.score)} points.`,
    );
  }
  if (day.tournamentToday === true) {
    out.push(
      'Today is Saturday, and the Crypt holds its tournament until midnight UTC. ' +
        'Runs entered today are tagged. The best score takes the crown.',
    );
  }
  return out;
}

// -------------------------------------------------------------- tournaments

/** Party-line lines. Each stays short enough to sit beside the SysOp tag. */
export function composeTournamentOpen(): string {
  return 'Saturday tournament is open. Enter the Crypt before midnight UTC.';
}

export function composeChampionLines(handle: string, score: number): string {
  return [
    `Tournament closed. The champion is ${cleanName(handle) || 'a caller'}.`,
    `${cleanCount(score)} points. The crown is theirs, such as it is.`,
  ].join('\n');
}

export function composeNoEntrants(): string {
  return 'Tournament closed. Nobody entered. The Crypt is unimpressed.';
}

/** The crowning addendum posted to General after a window closes. */
export function composeCrowningPost(
  windowKey: string,
  champion: { handle: string; score: number },
): string {
  const ms = dateKeyMs(windowKey);
  const header = renderHeader('CHAMPION', ms ?? Number.NaN);
  const prose = paragraphs([
    `The Saturday tournament of ${bbsDate(windowKey)} is closed, and the ledger is sealed.`,
    `${cleanName(champion.handle) || 'A caller'} took the Crypt with ${cleanCount(champion.score)} ` +
      'points. The crown is theirs until the next Saturday. Make them earn it back.',
  ]);
  return `${header.join('\n')}\n\n${prose}\n\n${SIGNOFF}`;
}

/**
 * The full bulletin: block-letter header with the summarized day's date
 * embedded, then the prose and sign-off (REQ-4.1).
 */
export function composeBulletin(day: DayData, reworded?: string): string {
  const header = renderHeader('BULLETIN', dateKeyMs(day.dateKey) ?? Number.NaN);
  return `${header.join('\n')}\n\n${composeBulletinBody(day, reworded)}`;
}
