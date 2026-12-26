# Architecture
```mermaid
flowchart LR
  B[Browser canvas<br>Yjs + IndexedDB] <-- WebSocket --> S
  B -- REST --> S[Server process<br>API + Hocuspocus]
  T[Test client] -- REST --> S
  S --> D[(SQLite on volume)]
  W[AI worker process] -- claim job / return plan over HTTP --> S
  W --> G[Gemini]
```
`start.js` runs the server and worker as separate processes in one container. The API and sync server share a process. The worker has no database access.

## Data model
Each board is one Y.Doc:
- `objects`: Y.Map of id to Y.Map {type, x, y, w, h, color?, from?, to?, text: Y.Text}
- `jobs`: AI progress. `meta`: tells clients to refetch comments.

SQLite: users, workspaces, ws_members, boards, board_members, links, updates, versions, comments, notifications, queue, jobs (AI undo records).

## Permissions
The server checks roles on every REST call and socket. Account roles are read from the database, and sockets are reset when roles change. Commenter and viewer sockets are read-only.

## Conflict resolution
Yjs gives every operation an id (client, clock) and replicas converge whatever the delivery order.
- Different fields of one object: both edits survive.
- Same field at once: one value wins deterministically on all replicas. It is not decided by wall-clock time.
- Text: Y.Text merges insertions and deletions by character.
- Deleting an object while another user edits it: the deletion wins.

REST writes go into the same in-memory Y.Doc as sockets. Loaded boards are released after a minute without REST use.

## Snapshots and updates
Every update is appended to `updates`. After 500 new updates, or on loading a log over 500 rows, the log is replaced in one transaction by a single encoded state. Named versions are separate full states in `versions`.

## Restore and its limitation
Restore saves a "Before restore" version, then writes the old content as new edits, so clients do not simply merge the newer state back. Edits made offline before a client received the restore can still merge on top when it reconnects.

## AI jobs and undo
The server queues a job, the worker claims it and returns a plan, and the server applies it as CRDT edits. Unfinished claims are retried after two minutes.
The server records what the AI created and moved. "Undo AI" deletes created objects only if unchanged and restores positions only if nobody has moved the note since. Anyone with edit rights can use it.

## Trade-offs
- SQLite and in-memory docs mean one server instance. Scaling would need Redis pub/sub and Postgres.
- Viewport culling keeps normal zoom fast. Fully zoomed out, all nodes are drawn.
