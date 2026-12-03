// The SysOp's hands (sysop-agent task 6; REQ-1.1, REQ-2.1, REQ-3.1, REQ-5.1,
// REQ-7.1, REQ-8.1). Impure executor for the actions the rule engine
// decides. Each tool does its work, then appends its own sysop_log row in
// the same execution. A failed log write is swallowed by appendLog and
// never undoes the action.
import type { Db } from '../data/db.js';
import { insertPost } from '../data/boards.js';
import { loadDayData } from '../data/dayData.js';
import { enqueueNotice } from '../data/pendingNotices.js';
import { getMeta, LAST_BULLETIN_KEY, setMeta } from '../data/sysopMeta.js';
import { appendLog } from '../data/sysopLog.js';
import { ensureSysopUser } from '../data/users.js';
import {
  bbsDate,
  bulletinProse,
  composeBulletin,
  composeChampionLines,
  composeCrowningPost,
  composeGreeting,
  composeModerationNotice,
  composeNoEntrants,
  composePageResponse,
  composeTitleNotice,
  composeTournamentOpen,
  greetingProse,
} from './compose.js';
import type { RewordKind } from './llm.js';
import { TITLE_SEPARATOR, titledKey } from './rules.js';
import type { SysOpAction } from './types.js';

type Act<K extends SysOpAction['kind']> = Extract<SysOpAction, { kind: K }>;

/** The slice of the party line the tools need. */
export interface LineLike {
  sysopSay(text: string): void;
  presence(): string[];
}

/** The slice of the session registry the tools need. */
export interface DeliveryLike {
  /** True when the text reached the caller's terminal now. */
  deliver(handle: string, text: string): boolean;
}

export interface ToolDeps {
  db: Db;
  line: LineLike;
  registry: DeliveryLike;
  now?: () => number;
}

const GENERAL = 'General';

export class SysOpTools {
  private readonly now: () => number;

  constructor(private readonly deps: ToolDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * The text of an action that LLM mode may reword: greetings, bulletin
   * prose, page responses. Everything else (moderation, titles, logs,
   * tournament lines) is never reworded, so this returns null for it.
   */
  rewordable(action: SysOpAction): { kind: RewordKind; text: string } | null {
    switch (action.kind) {
      case 'Greet':
        return { kind: 'greeting', text: greetingProse(action.handle, action.variant) };
      case 'RespondToPage':
        return { kind: 'page', text: composePageResponse(action.handle, action.variant) };
      case 'PostBulletin':
        return { kind: 'bulletin', text: bulletinProse(loadDayData(this.deps.db, action.dateKey)) };
      default:
        return null;
    }
  }

  /**
   * Run one decided action. Throws if the action itself failed.
   * `reworded` is LLM-mode prose for a rewordable action; unusable text
   * is ignored in favor of the deterministic version.
   */
  execute(action: SysOpAction, reworded?: string): void {
    switch (action.kind) {
      case 'Greet':
        return this.greet(action, reworded);
      case 'Moderate':
        return this.moderate(action);
      case 'AwardTitle':
        return this.awardTitle(action);
      case 'TagTournament':
        return this.tagTournament(action);
      case 'RespondToPage':
        return this.respondToPage(action, reworded);
      case 'OpenTournament':
        return this.openTournament();
      case 'CrownChampion':
        return this.crownChampion(action);
      case 'PostBulletin':
        this.postBulletin(action, reworded);
        return;
    }
  }

  /** Tell a caller now if they are on the wire, else leave a note for next login. */
  private notify(userId: number, handle: string, text: string): 'now' | 'queued' {
    if (this.deps.registry.deliver(handle, text)) return 'now';
    enqueueNotice(this.deps.db, userId, text, this.now());
    return 'queued';
  }

  greet(a: Act<'Greet'>, reworded?: string): void {
    const how = this.notify(a.userId, a.handle, composeGreeting(a.handle, a.variant, reworded));
    appendLog(
      'GREET',
      how === 'now'
        ? `Greeted ${a.handle} at the door.`
        : `${a.handle} was gone before I could say hello. A note waits for their next call.`,
      this.deps.db,
    );
  }

  moderate(a: Act<'Moderate'>): void {
    const { db } = this.deps;
    const table = a.target === 'post' ? 'posts' : 'replies';
    const res = db
      .prepare(`UPDATE ${table} SET deleted_utc = ? WHERE id = ? AND deleted_utc IS NULL`)
      .run(this.now(), a.id);
    // Already gone (removed by another hand): nothing to notify, nothing to log.
    if (Number(res.changes) === 0) return;
    let how: 'now' | 'queued' | 'lost' = 'lost';
    try {
      how = this.notify(a.authorId, a.authorHandle, composeModerationNotice(a.target, a.word, a.boardName));
    } catch {
      // The post is gone; the notice could not be queued either. The log says so.
    }
    const what = a.target === 'post' ? 'post' : 'reply';
    appendLog(
      'MODERATE',
      `Removed a ${what} by ${a.authorHandle} on ${a.boardName}. The word "${a.word}" is not welcome here.` +
        (how === 'queued' ? ' Notice left for their next call.' : ''),
      db,
    );
  }

  awardTitle(a: Act<'AwardTitle'>): void {
    const { db } = this.deps;
    const row = db.prepare('SELECT title FROM users WHERE id = ?').get(a.userId) as
      | { title: string | null }
      | undefined;
    if (row === undefined) return;
    if (getMeta(db, titledKey(a.runId)) !== null) return; // this run has had its title
    const held = (row.title ?? '').split(TITLE_SEPARATOR).filter((t) => t.length > 0);
    if (held.includes(a.title)) return; // never awarded twice
    const next = [...held, a.title].join(TITLE_SEPARATOR);
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE users SET title = ? WHERE id = ?').run(next, a.userId);
      setMeta(db, titledKey(a.runId), String(a.userId));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    try {
      this.notify(a.userId, a.handle, composeTitleNotice(a.handle, a.title, a.citation));
    } catch {
      // The title stands even if the paperwork cannot be delivered.
    }
    appendLog('TITLE', `${a.handle} was granted the title of ${a.title}, ${a.citation}.`, db);
  }

  tagTournament(a: Act<'TagTournament'>): void {
    const { db } = this.deps;
    const res = db.prepare('UPDATE door_runs SET tournament = 1 WHERE id = ?').run(a.runId);
    if (Number(res.changes) === 0) return;
    const who = db
      .prepare('SELECT u.handle AS handle FROM door_runs r JOIN users u ON u.id = r.user_id WHERE r.id = ?')
      .get(a.runId) as { handle: string } | undefined;
    appendLog(
      'TOURNAMENT',
      `${who?.handle ?? 'A caller'} descended into the Crypt during the tournament. The run is entered in the ledger.`,
      db,
    );
  }

  /** Say something on the party line, attributed to the SysOp, and log it. */
  announce(text: string, kind = 'ANNOUNCE', detail = 'I said a few words on the party line.'): void {
    for (const line of text.split('\n')) this.deps.line.sysopSay(line);
    appendLog(kind, detail, this.deps.db);
  }

  openTournament(): void {
    this.announce(
      composeTournamentOpen(),
      'TOURNAMENT',
      'I declared the Saturday tournament open. The Crypt takes entrants until midnight.',
    );
  }

  /** Announce the champion on the line, then post the crowning addendum to General. */
  crownChampion(a: Act<'CrownChampion'>): void {
    const { db } = this.deps;
    const c = a.champion;
    if (c === null) {
      this.announce(composeNoEntrants(), 'TOURNAMENT', 'The tournament closed with no entrants.');
      return;
    }
    this.announce(
      composeChampionLines(c.handle, c.score),
      'TOURNAMENT',
      `${c.handle} was crowned champion of the Saturday tournament with ${c.score} points.`,
    );
    const generalId = this.generalId();
    const sysop = ensureSysopUser(db);
    insertPost(
      db,
      generalId,
      sysop.id,
      `Tournament results for ${bbsDate(a.windowKey)}`,
      composeCrowningPost(a.windowKey, { handle: c.handle, score: c.score }),
    );
  }

  private generalId(): number {
    const general = this.deps.db.prepare('SELECT id FROM boards WHERE name = ?').get(GENERAL) as
      | { id: number }
      | undefined;
    if (general === undefined) throw new Error('General is missing from the board list');
    return general.id;
  }

  respondToPage(a: Act<'RespondToPage'>, reworded?: string): void {
    const text = composePageResponse(a.handle, a.variant, reworded);
    const onLine = this.deps.line
      .presence()
      .some((h) => h.toLowerCase() === a.handle.toLowerCase());
    if (onLine) {
      this.deps.line.sysopSay(text);
    } else {
      // Not on the line: answer to the caller's own terminal if they are on the wire.
      this.deps.registry.deliver(a.handle, `The SysOp | ${text}`);
    }
    appendLog('PAGE_ANSWER', `Answered ${a.handle}'s page.`, this.deps.db);
  }

  /**
   * Post the nightly bulletin to General as the seeded SysOp user and
   * record the day as done, in one transaction. Returns the post id.
   */
  postBulletin(a: Act<'PostBulletin'>, reworded?: string): number {
    const { db } = this.deps;
    const generalId = this.generalId();
    const sysop = ensureSysopUser(db);
    const text = composeBulletin(loadDayData(db, a.dateKey), reworded);
    let postId: number;
    db.exec('BEGIN');
    try {
      postId = insertPost(db, generalId, sysop.id, `Bulletin for ${bbsDate(a.dateKey)}`, text);
      setMeta(db, LAST_BULLETIN_KEY, a.dateKey);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    appendLog('BULLETIN', `I posted the bulletin for ${bbsDate(a.dateKey)} on General.`, db);
    return postId;
  }
}
