# Architecture
    Browser (Yjs + IndexedDB) <-- WebSocket --> Hocuspocus --> SQLite (update log)
    REST client --> Express --> direct connection to the same Y.Doc

## Data model
`objects`: Y.Map of id to Y.Map {type, x, y, w, h, text: Y.Text}.
Edits to different fields both survive. Concurrent writes to one field converge on one value. Text merges by character.

## Storage
Each Yjs update is appended. On load, a log over 500 rows is replaced by one snapshot in a transaction.

## Trade-offs
One process with SQLite: simple, but needs a persistent disk and does not scale horizontally.
Compaction runs only on load.

## AI jobs
Jobs run asynchronously in the server process (not yet a separate worker). Progress and results are CRDT edits. Undo values are stored in SQLite and applied only to objects unchanged since.
