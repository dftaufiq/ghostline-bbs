# Design — door-game

## Architecture

The game is a pure state machine plus a thin impure shell, mirroring the parser/router split of terminal-session. `src/door/engine.ts` holds the pure core: `initialState(seed)`, `step(state, command): StepResult`, `finalize(state): RunOutcome`. The shell (`src/door/screen.ts`) is the `Screen` implementation that renders `StepResult` strings and owns nothing but the run state and a session reference; all persistence goes through `src/data/doorRuns.ts`.

```
session/router ──D──▶ door/screen (DoorScreen: render, prompts)
                          │ line input
                     door/engine (pure: state × command → state + events)
                          │ on run end
                     data/doorRuns (runs, best score, leaderboard) + event bus emit
```

Determinism: the world is generated from the seed by a pure generator; the Phantom Carrier's schedule is precomputed at run start (a list of room ids per turn), never random at step time. No wall clock, no Math.random anywhere in the engine.

## Components

### `src/door/world.ts` (pure)
- `buildWorld(seed: number): World` — a fixed 12-room crypt map: rooms laid out on a grid, one entry, one exit, artifact placement. The layout is a constant table; the seed varies artifact placement and the carrier schedule via a small deterministic PRNG (mulberry32 — ~6 lines, no dependency). Fixed tournament seed default (`GHOSTLINE_TOURNAMENT_SEED`, default 1993) makes every judge see the same crypt.
- Artifacts: 6 baud-rate artifacts (300 Bone Whistle 30, 1200 Dusty Handset 50, 2400 Modem of Last Rites 80, 9600 Copper Coil 100, 14.4k Ghost Card 120, 28.8k Relic of the Carrier 150). Point values are constants in `world.ts`.
- Exit room gate: opens at ≥ 4 artifacts (REQ-4.1). Carrier schedule length < max-turns cap (99), so a stalled run dies.

### `src/door/engine.ts` (pure — PBT target)
- `RunState = { seed, roomId, turns, inventory: ItemId[], score, status: 'playing' | 'dead' | 'escaped' | 'quit' }`.
- `step(state, command): StepResult` where `StepResult = { state, output: string[], tookTurn: boolean, event?: 'PICKUP' | 'DEATH' | 'ESCAPE' }`. Total function: unknown commands return an in-world line with `tookTurn: false`; malformed input (control chars, ANSI, huge lines) is normalized the same way the Module 1 parser does it (strip controls, trim, cap length 256 before matching).
- `finalize(state): RunOutcome = { score, turns, artifacts, status }` — score = sum(inventory) + (status === 'escaped' ? max(0, 200 − 5 × turns) : 0). Death scores 0. `quit` never reaches `finalize` as a scored outcome.
- Monotonicity by construction: `step` only adds points on `PICKUP`; the bonus is computed once in `finalize` and is a function of turns, applied only on escape. The PBT asserts it anyway.

### `src/door/screen.ts`
- `DoorScreen implements Screen`: title card (ANSI from `public/ansi/door-title.ans`, fallback plain), intro text, then room rendering loop. `onLine` maps input to `engine.step`; `onKey` not used in-game (line-mode only).
- Renders: room name, description, exits line, contents, faint-carrier hint when adjacent (REQ-3.1). Score line after each pickup. `Q`/`QUIT` → unrecorded quit. `SCORES` available in-game.
- Keeps `runId` in the session's `moduleContext.doorRunId` so Module 1 resume restores an in-progress run (state is session-held; a run only persists on completion).

### `src/door/commands.ts` (pure)
- `parseDoorCommand(line): DoorCommand` — union `{kind:'move', dir} | {kind:'look'} | {kind:'take', item} | {kind:'inv'} | {kind:'score'} | {kind:'scores'} | {kind:'quit'} | {kind:'unknown', raw}`. Case-insensitive, accepts both single letters and words (`N`/`NORTH`, `I`/`INV`). PBT: arbitrary strings never throw, always a valid member.

### `src/door/leaderboard.ts`
- `topRuns(limit): RunRow[]` and `isPersonalBest(userId, score): boolean` — thin wrappers over `src/data/doorRuns.ts` prepared statements.
- Ordering rule implemented once in SQL: `ORDER BY score DESC, id ASC` (strict total order, REQ-5.1). The PBT checks the ordering property against arbitrary inserted run sets by driving the SQL through the data layer on `:memory:`.

## Data models

```sql
door_runs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  seed INTEGER NOT NULL,
  score INTEGER NOT NULL,
  turns INTEGER NOT NULL,
  artifacts INTEGER NOT NULL,      -- count collected
  outcome TEXT NOT NULL,           -- 'ESCAPED' | 'DIED'
  created_utc INTEGER NOT NULL
);
CREATE INDEX idx_door_runs_board ON door_runs(score DESC, id);

user_best(                        -- derived cache, recomputed on insert
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  best_score INTEGER NOT NULL,
  run_id INTEGER NOT NULL REFERENCES door_runs(id)
);
```

`user_best` is maintained by the same insert transaction in `doorRuns.ts` (update if higher). The leaderboard reads `door_runs` joined with `users` for handles; personal best reads `user_best`. Best score per user is thus never lost if the leaderboard query changes.

Event bus emissions: `RUN_FINISHED {userId, handle, score, turns, outcome, runId}` — consumed by the SysOp agent (titles, nightly bulletin, tournament scores).

## Error handling

- `step` cannot throw by construction (pure, total). The screen wraps `finalize` + persistence in try/catch: on failure, in-world "The crypt flickers…" line, run discarded, best score untouched (REQ-7.1).
- Persistence failures never surface as stack traces; the session stays alive.
- Corrupt `moduleContext.doorRunId` (stale id) → treated as no run in progress; menu re-entry starts fresh.

## Testing strategy

- **Unit**:
  - `buildWorld` determinism: same seed → identical world (deep-equal), different seed → different artifact placement; fixed seed 1993 shape pinned.
  - `step`: move through exits, missing exit refusal, take/inv/score outputs, unknown command (in-world, no turn), quit path.
  - `finalize`: bonus arithmetic at boundary turns (0, 40, 60+), death = 0, escape requires 4 artifacts.
  - Leaderboard SQL: ties broken by run id (insert order).
- **Property-based** (fast-check):
  - **Score monotonicity**: generate arbitrary command sequences from a valid command alphabet; fold through `step`; the running `score` never decreases, and `finalize.score` ≥ running artifact score.
  - **Leaderboard ordering**: for arbitrary sets of runs (scores, ids), the ranked list is strictly ordered by (score desc, id asc) and contains exactly the inserted rows.
  - **Never-throw**: `parseDoorCommand` and `step` on arbitrary `fc.string()` inputs return valid values; state remains a valid `RunState` (structural invariant check after each step).
- **Integration**: through the live terminal (Module 1 ws client): `D` → play a scripted winning sequence → escape → score rendered → `SCORES` shows the run; restart server, `SCORES` still shows it (persistence); a second scripted run with fewer points does not replace the best.
