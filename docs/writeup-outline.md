# Kiro Write-up — Outline (filled in during the build)

The Devpost submission requires a write-up on how Kiro was used; judges score
"Technological Implementation" (20%) largely from this + the `/.kiro` directory.
Fill each section with concrete, true details as the build progresses. Do not
claim usage that did not happen.

## Surface
- Kiro CLI (version: 3.6.2) driven from a Linux VM, headless `--no-interactive`
  task execution + interactive spec refinement sessions.
- (IDE/Web/Crew: only if actually tried — note differences honestly.)

## Spec-driven development
- Specs created per module: terminal, boards, party-line, door-game, sysop-agent.
- How requirements (EARS) were phrased; one example of a requirement that changed
  the design; comparison vs vibe coding from our own experience in this build.

## Steering docs
- product.md / tech.md / structure.md + SysOp tone steering.
- Which steering rule made the biggest measurable difference (example prompt before/after).

## Custom agents
- `.kiro/agents/sysop-dev.json` (or final name): tools allowed, prompt, why.

## Agent hooks
- Hook: run related tests on file save. Hook: regenerate ANSI banner.
- Concrete time saved / bug caught.

## Property-based testing
- Parser + scoring properties (fast-check); bugs PBT caught that unit tests missed.

## MCP / Powers
- Only if used; otherwise omit this section entirely.
