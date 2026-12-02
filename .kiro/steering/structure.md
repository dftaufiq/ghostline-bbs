# Structure — GhostLine BBS

## Repo layout
```
ghostline-bbs/
├── src/
│   ├── server.ts          # HTTP + WebSocket bootstrap, static file serving
│   ├── types.ts            # shared types (no any in public APIs)
│   ├── session/            # terminal sessions, login, reconnect/resume, command parser
│   ├── boards/             # message boards: post, reply, list, pagination
│   ├── chat/               # party line channel, slash commands
│   ├── door/               # "Crypt of the Dead Modem": rooms, artifacts, scoring, leaderboard
│   ├── sysop/              # agent loop, rule engine, bulletins, moderation, SysOp log
│   └── data/               # SQLite access layer (prepared statements, migrations)
├── public/                 # static front-end, served as-is
│   ├── index.html          # terminal client page
│   ├── term.js             # xterm.js wiring, WebSocket client, reconnect
│   └── ansi/               # hand-rolled ANSI art assets (banners, headers)
├── data/                   # runtime data (gitignored): ghostline.db
├── tests/                  # unit tests + property-based tests (fast-check)
├── docs/                   # spec-draft.md and build documentation
├── .kiro/                  # steering, specs, hooks
├── package.json
├── tsconfig.json
├── LICENSE
└── README.md
```

## Notes
- `src/` mirrors the six features; module 1 (terminal/session) is the spine — everything else hangs off the parser's routing.
- `public/ansi/` art is plain `.ans`/text files the SysOp and screens render; no binary assets.
- `data/` is gitignored; the server creates and seeds the SQLite database on first run. Judges start from a clean checkout.
- `tests/` splits into `tests/unit/` and `tests/property/` once there is more than a handful; start with a flat directory and split when it earns it.
- No `dist/` committed; build output is generated. No scratch or temp files checked in.
