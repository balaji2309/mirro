import crypto from 'node:crypto';
import * as Y from 'yjs';

export function mountCollab({ app, db, route, withDoc, auth }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY, board TEXT, name TEXT, state BLOB, at INTEGER);
    CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, board TEXT, object TEXT, author TEXT, text TEXT, at INTEGER, uid TEXT);
    CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, uid TEXT, board TEXT, text TEXT, at INTEGER, seen INTEGER);`);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const any = ['owner', 'editor', 'commenter', 'viewer'], editors = ['owner', 'editor'];
  const who = req => open(req);
  let open = () => null;
  const snapshot = async (board, name) => {
    const state = await withDoc(board, (_, doc) => Y.encodeStateAsUpdate(doc));
    const id = crypto.randomUUID();
    run('INSERT INTO versions VALUES(?,?,?,?,?)', id, board, name, Buffer.from(state), Date.now());
    return id;
  };

  app.get('/api/boards/:board/versions', route(any, (req, res) =>
    res.json({ versions: all('SELECT id, name, at FROM versions WHERE board=? ORDER BY at DESC', req.params.board) })));
  app.post('/api/boards/:board/versions', route(editors, async (req, res) =>
    res.status(201).json({ id: await snapshot(req.params.board, String(req.body?.name || 'Checkpoint').slice(0, 80)) })));
  app.post('/api/boards/:board/versions/:id/restore', route(editors, async (req, res) => {
    const { board, id } = req.params;
    const row = db.prepare('SELECT state FROM versions WHERE id=? AND board=?').get(id, board);
    if (!row) return res.status(404).json({ error: 'not found' });
    const old = new Y.Doc();
    Y.applyUpdate(old, row.state);
    const target = old.getMap('objects').toJSON();
    await snapshot(board, 'Before restore');
    // Written as new edits, so clients holding newer history converge on the old content.
    await withDoc(board, m => {
      for (const key of [...m.keys()]) if (!target[key]) m.delete(key);
      for (const [key, { text = '', ...fields }] of Object.entries(target)) {
        let o = m.get(key);
        if (!o) { o = new Y.Map(); m.set(key, o); o.set('text', new Y.Text()); }
        for (const k of [...o.keys()]) if (k !== 'text' && !(k in fields)) o.delete(k);
        for (const [k, v] of Object.entries(fields)) if (o.get(k) !== v) o.set(k, v);
        const t = o.get('text');
        if (t.toString() !== text) { t.delete(0, t.length); t.insert(0, text); }
      }
    });
    old.destroy();
    res.json({ ok: true });
  }));

  // Everyone who can open the board, for @mentions.
  const people = board => all(`SELECT id, name, email FROM users WHERE id IN
    (SELECT m.uid FROM ws_members m JOIN boards b ON b.ws=m.ws WHERE b.id=? UNION SELECT uid FROM board_members WHERE board=?)`, board, board);
  const handle = s => s.toLowerCase().replace(/\s+/g, '');

  app.get('/api/boards/:board/comments', route(any, (req, res) => res.json({
    comments: all('SELECT id, object, author, text, at FROM comments WHERE board=? ORDER BY at', req.params.board),
    mentionable: people(req.params.board).map(p => handle(p.name)) })));
  app.post('/api/boards/:board/comments', route(['owner', 'editor', 'commenter'], async (req, res) => {
    const { board } = req.params, { object, text } = req.body || {}, me = who(req);
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) return res.status(400).json({ error: 'Comment must be 1 to 1000 characters' });
    if (!await withDoc(board, m => m.has(object))) return res.status(404).json({ error: 'object not found' });
    const members = people(board), author = members.find(p => p.id === me.uid)?.name || me.role;
    const words = new Set([...text.matchAll(/@([^\s,;:!?]+)/g)].map(x => x[1].toLowerCase().replace(/\.+$/, '')));
    const thread = new Set(all('SELECT uid FROM comments WHERE board=? AND object=?', board, object).map(r => r.uid));
    run('INSERT INTO comments VALUES(?,?,?,?,?,?,?)', crypto.randomUUID(), board, object, author, text, Date.now(), me.uid || null);
    for (const p of members) {
      const mentioned = words.has(handle(p.name)) || words.has(p.email);
      if (p.id !== me.uid && (mentioned || thread.has(p.id)))
        run('INSERT INTO notifications VALUES(?,?,?,?,?,0)', crypto.randomUUID(), p.id, board,
          `${author} ${mentioned ? 'mentioned you' : 'replied'}: ${text.slice(0, 120)}`, Date.now());
    }
    await withDoc(board, (_, doc) => doc.getMap('meta').set('comments', crypto.randomUUID()));
    res.status(201).json({ ok: true });
  }));

  app.get('/api/notifications', auth((req, res, uid) =>
    res.json({ notifications: all('SELECT board, text, at, seen FROM notifications WHERE uid=? ORDER BY at DESC LIMIT 50', uid) })));
  app.post('/api/notifications/read', auth((req, res, uid) => { run('UPDATE notifications SET seen=1 WHERE uid=?', uid); res.json({ ok: true }); }));

  return { setReader: fn => { open = fn; } };
}
