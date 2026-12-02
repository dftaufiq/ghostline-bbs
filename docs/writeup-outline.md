# Kiro Write-up — Outline (filled in during the build)

The Devpost submission requires a write-up on how Kiro was used; judges score
"Technological Implementation" (20%) largely from this + the `/.kiro` directory.
Fill each section with concrete, true details as the build progresses. Do not
claim usage that did not happen.

## Surface
- Kiro CLI 3.6.2 on a Linux VM, driven headlessly: `kiro-cli chat --no-interactive`
  sessions for steering initialization, spec generation, and spec-task execution;
  `kiro-cli agent create` scaffolded the custom agent. All `.kiro` artifacts in
  this repo were produced by those sessions (see git history).
- Credits: Kiro Free monthly allotment + the 4,000-credit Kiroween grant
  ("kiroween2-6") on the same account.

## Spec-driven development
- Six specs under `.kiro/specs/`, one per module: terminal-session, message-boards,
  party-line, door-game, sysop-agent, file-area. Each has requirements.md (user
  stories + EARS acceptance criteria), design.md, and tasks.md with per-task
  requirement references.
- Example of a requirement shaping design: the terminal spec's "the parser shall
  never throw on arbitrary input" forced a pure, I/O-free `parseLine`/`isHotkey`
  design and made parser totality a named property-based test in the task list.
- The first runnable slice (scaffold → data layer → protocol → parser → auth →
  menu/router → boards schema/seed/service/screens → xterm.js front-end) was
  executed by the custom agent working task-by-task from those task lists.

## Steering docs
- `.kiro/steering/product.md` (vision, judge path as acceptance bar), `tech.md`
  (Node 24 + TypeScript strict, `ws`, `node:sqlite`, no runtime API keys,
  deterministic SysOp), `structure.md` (repo layout mirroring the six modules),
  `sysop-voice.md` (the SysOp character bible).
- Biggest visible effect so far: sysop-voice.md. Every user-facing string in the
  running slice is in-world — registration ends with the SysOp greeting, posting
  confirms with "The chalk took the writing", and logoff signs off
  "— The SysOp (deceased, still on duty)".

## Custom agents
- `.kiro/agents/sysop-dev.json` — created with `kiro-cli agent create`, then
  customized in a Kiro session: prompt binding it to the specs + steering, the
  four steering files and `docs/spec-draft.md` as resources, and a test hook
  (below). Validated with `kiro-cli agent validate`; discovered as a workspace
  agent. All implementation sessions run under `--agent sysop-dev`.

## Agent hooks
- `PostToolUse` hook `run-tests-after-writes` in the sysop-dev config: matches the
  file-write tools and runs `npm test --silent` after changes.
- (Planned, not yet done: hook to regenerate the ANSI banner from its template.)

## Property-based testing
- Properties are specified in the specs (parser totality, pagination bounds,
  announcement determinism, score monotonicity, leaderboard ordering) with
  fast-check named as the library. Execution status: unit tests exist and pass
  (render utils, user auth — 10 tests); the PBT suites are still to be written
  during the module build-out. This section will be updated with what PBT catches.

## MCP / Powers
- Only if used; otherwise omit this section entirely.
