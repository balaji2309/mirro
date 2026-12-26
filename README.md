# Mirro
Realtime collaborative whiteboard.

## Setup (Node 22.13 or newer)
    npm install
    cp .env.example .env    # set SECRET
    npm run build
    node --env-file=.env server.js
    npm test

## Test logins
`curl -X POST localhost:3000/api/eval/session`, then open `http://localhost:3000/#board=BOARD_ID&token=TOKEN`.

## Feature status
- Done: signup, login, workspaces, boards, member roles, share links.
- Done: eval hooks, server-side roles, live sync, stored updates with compaction.
- Done, tested against a stub only: AI clustering (shift-click notes to select), text to diagram, summary, shared AI undo.
- Done: canvas (pan, zoom, select, move, resize, delete, connectors, frames, colours, undo/redo), offline cache, cursors.
- Done: version history and restore, compaction, comments, mentions, in-app notifications.
- Not done: separate AI worker.

## AI setup
Put GEMINI_API_KEY in `.env` (ignored by Git) or your host's environment settings.

## AI usage log
- 26 Dec: Claude generated history, comments, notifications, viewport culling and their tests.
- 26 Dec: Claude generated the M2 editing tools and styling.
- 26 Dec: Claude generated accounts, the home page and their test.
- 26 Dec: Claude replaced better-sqlite3 with node:sqlite.
- 26 Dec: Claude generated the AI facilitator and its test.
- 26 Dec: Claude generated the initial server, client, smoke test and docs.

## Deploy
Use an always-on Docker host with a persistent disk mounted at `/data`. Set `SECRET`, `EVAL_HOOKS=1`, `GEMINI_API_KEY` and `GEMINI_MODEL` in the host's settings. Run one instance only.
