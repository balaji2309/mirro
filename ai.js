import crypto from 'node:crypto';
import * as Y from 'yjs';

const KINDS = ['cluster', 'diagram', 'summary'];

export function mountAI({ app, db, route, withDoc }) {
  db.exec(`CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, board TEXT, changes TEXT);
    CREATE TABLE IF NOT EXISTS queue(id TEXT PRIMARY KEY, board TEXT, payload TEXT, claimed INTEGER);`);
  const status = (board, id, state, note = '') =>
    withDoc(board, (_, doc) => doc.getMap('jobs').set(id, { state, note, at: Date.now() }));
  const key = Buffer.from(crypto.createHmac('sha256', process.env.SECRET).update('worker').digest('base64url'));
  const worker = fn => async (req, res) => {
    const given = Buffer.from(req.headers['x-worker-key'] || '');
    if (given.length !== key.length || !crypto.timingSafeEqual(given, key)) return res.status(401).end();
    await fn(req, res);
  };

  app.post('/api/boards/:board/ai', route(['owner', 'editor'], async (req, res) => {
    const { kind, ids = [], prompt = '' } = req.body || {}, { board } = req.params;
    if (!KINDS.includes(kind) || !Array.isArray(ids) || typeof prompt !== 'string' || prompt.length > 1000)
      return res.status(400).json({ error: 'invalid request' });
    if (db.prepare('SELECT 1 FROM queue WHERE board=?').get(board) || db.prepare('SELECT COUNT(*) n FROM queue').get().n >= 10)
      return res.status(429).json({ error: 'AI is busy, try again shortly' });
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO queue VALUES(?,?,?,0)').run(id, board, JSON.stringify({ kind, ids, prompt }));
    await status(board, id, 'queued');
    res.status(202).json({ job_id: id });
  }));

  // A job whose worker died is handed out again after two minutes.
  app.post('/internal/claim', worker(async (req, res) => {
    const row = db.prepare('SELECT * FROM queue WHERE claimed < ? LIMIT 1').get(Date.now() - 120000);
    if (!row) return res.json({ job: null });
    db.prepare('UPDATE queue SET claimed=? WHERE id=?').run(Date.now(), row.id);
    await status(row.board, row.id, 'running', 'Asking Gemini');
    const objects = await withDoc(row.board, m => [...m].map(([id, o]) => ({ id, ...o.toJSON() })));
    const top = Math.max(0, ...objects.map(o => o.y + o.h + 80));
    res.json({ job: { id: row.id, ...JSON.parse(row.payload), objects, top } });
  }));

  app.post('/internal/jobs/:id', worker(async (req, res) => {
    const row = db.prepare('SELECT board FROM queue WHERE id=?').get(req.params.id);
    if (!row) return res.json({ ok: false });
    db.prepare('DELETE FROM queue WHERE id=?').run(req.params.id);
    const { board } = row, id = req.params.id, { plan, error } = req.body;
    if (error) { await status(board, id, 'failed', String(error).slice(0, 200)); return res.json({ ok: true }); }
      const changes = { created: [], moved: [] };
      await withDoc(board, m => {
        for (const { id: key, text, ...fields } of plan.create) {
          const o = new Y.Map();
          m.set(key, o);
          for (const [k, v] of Object.entries(fields)) o.set(k, v);
          o.set('text', new Y.Text(text));
          changes.created.push({ id: key, after: JSON.stringify(o.toJSON()) });
        }
        for (const { id: key, x, y } of plan.move) {
          const o = m.get(key);
          if (!o) continue;
          changes.moved.push({ id: key, before: [o.get('x'), o.get('y')], after: [x, y] });
          o.set('x', x); o.set('y', y);
        }
      });
      db.prepare('INSERT INTO jobs VALUES(?,?,?)').run(id, board, JSON.stringify(changes));
      await status(board, id, 'done');
    res.json({ ok: true });
  }));

  // Shared undo: revert only what nobody has edited since the AI did.
  app.post('/api/boards/:board/ai/:job/undo', route(['owner', 'editor'], async (req, res) => {
    const { board, job } = req.params;
    const row = db.prepare('SELECT changes FROM jobs WHERE id=? AND board=?').get(job, board);
    if (!row) return res.status(404).json({ error: 'nothing to undo' });
    const { created, moved } = JSON.parse(row.changes);
    await withDoc(board, m => {
      for (const c of created) if (JSON.stringify(m.get(c.id)?.toJSON()) === c.after) m.delete(c.id);
      for (const c of moved) {
        const o = m.get(c.id);
        if (o && o.get('x') === c.after[0] && o.get('y') === c.after[1]) { o.set('x', c.before[0]); o.set('y', c.before[1]); }
      }
    });
    db.prepare('DELETE FROM jobs WHERE id=?').run(job);
    await status(board, job, 'undone');
    res.json({ ok: true });
  }));
}
