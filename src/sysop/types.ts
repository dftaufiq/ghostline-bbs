// Shared shapes for the SysOp agent (sysop-agent design: Triggers,
// WorldSnapshot, SysOpAction). Plain data only, so the rule engine can
// be fed arbitrary values in property tests.

/** A drained bus event, stamped with the wall-clock ms it was drained. */
export type SysOpEvent =
  | { kind: 'USER_JOINED'; userId: number; handle: string; atMs: number }
  | { kind: 'POST_CREATED'; userId: number; boardId: number; postId: number; atMs: number }
  | {
      kind: 'REPLY_CREATED';
      userId: number;
      boardId: number;
      postId: number;
      replyId: number;
      atMs: number;
    }
  | { kind: 'PAGE_SYSOP'; handle: string; message: string; atMs: number }
  | {
      kind: 'RUN_FINISHED';
      userId: number;
      handle: string;
      score: number;
      turns: number;
      outcome: 'ESCAPED' | 'DIED';
      runId: number;
      atMs: number;
    };

export interface ChampionSnap {
  runId: number;
  userId: number;
  handle: string;
  score: number;
}

export interface Triggers {
  events: SysOpEvent[];
  /** Date key (YYYY-MM-DD, UTC) of the day to summarize, when the day rolled over. */
  dayRollover: string | null;
  /** Window key (the Saturday's date) when the tournament should be announced open. */
  tournamentOpen?: string | null;
  /** A window that just closed, with its champion (null: nobody entered). */
  tournamentClose?: { windowKey: string; champion: ChampionSnap | null } | null;
}

/** Stored text the moderation rule may inspect. Replies have no subject. */
export interface ContentSnap {
  kind: 'post' | 'reply';
  id: number;
  authorId: number;
  authorHandle: string;
  boardName: string;
  subject: string;
  body: string;
}

/** What the title and tournament rules need to know about one finished run. */
export interface RunSnap {
  runId: number;
  userId: number;
  handle: string;
  score: number;
  outcome: 'ESCAPED' | 'DIED';
  createdUtc: number;
  /** Escaped runs by this caller up to and including this run. */
  escapesThrough: number;
  /** Titles the caller held before this decision pass. */
  titlesHeld: string[];
  /** True once this run has already earned its one title. */
  titled: boolean;
}

export interface WorldSnapshot {
  words: string[];
  content: ContentSnap[];
  runs: RunSnap[];
}

export type SysOpAction =
  | { kind: 'Greet'; userId: number; handle: string; variant: number }
  | {
      kind: 'Moderate';
      target: 'post' | 'reply';
      id: number;
      word: string;
      authorId: number;
      authorHandle: string;
      boardName: string;
    }
  | {
      kind: 'AwardTitle';
      userId: number;
      handle: string;
      runId: number;
      title: string;
      citation: string;
    }
  | { kind: 'TagTournament'; runId: number }
  | { kind: 'RespondToPage'; handle: string; variant: number }
  | { kind: 'OpenTournament'; windowKey: string }
  | { kind: 'CrownChampion'; windowKey: string; champion: ChampionSnap | null }
  | { kind: 'PostBulletin'; dateKey: string };
