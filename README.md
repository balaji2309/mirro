# Mirro
Realtime collaborative whiteboard with an AI facilitator. See ARCHITECTURE.md.

## Setup (Node 22.13 or newer)
    npm install
    cp .env.example .env
    npm run build
    node --env-file=.env start.js
    npm test

## Environment (.env.example)
| Name | Purpose |
|---|---|
| SECRET | Required. Long random string that signs tokens |
| GEMINI_API_KEY | Required for AI. Never commit it |
| GEMINI_MODEL | Gemini model name |
| EVAL_HOOKS | 1 enables POST /api/eval/session |
| SEED_DEMO | 1 creates the public demo logins |
| PORT, DB_PATH | Port and SQLite file (/data/mirro.db in Docker) |

## Test logins (with SEED_DEMO=1)
Open `/home.html`. Password for all: `mirro-demo-2026`

owner@demo.mirro, editor@demo.mirro, commenter@demo.mirro, viewer@demo.mirro

## Feature status
| Area | Status |
|---|---|
| M1 auth, workspaces, roles, share links | Done |
| M2 canvas, per-user undo/redo | Done. No pinch zoom |
| M3 sync, cursors, offline cache | Done. Reloading the page while offline is not supported |
| M4 compaction, restore, 2,000 objects | Done |
| M5 comments, mentions, notifications | Done. One flat thread per object, in-app alerts only |
| M6 cluster, diagram, summary, shared undo | Done. Separate worker process |
| Export, templates, bonus features | Not done |

## Tests
`npm test` covers sync, role checks, AI diagram and undo (stubbed Gemini), accounts, restore and comment roles.
`scripts/seed.js <url> <boardId> <token>` adds 2,000 objects.

## AI usage log
Claude (Anthropic) wrote the code, tests and documentation from my requests.
- 26 Dec: sync server, eval hooks, canvas, AI facilitator.
- 26 Dec: node:sqlite swap, accounts and sharing, editing tools and styling, Dockerfile.
- 26 Dec: history, comments, notifications, 2,000-object optimisation, separate worker, docs.
