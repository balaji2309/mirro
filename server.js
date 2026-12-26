import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer } from 'ws';
import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { mountAI } from './ai.js';
import { mountCollab } from './collab.js';
import { createAccounts } from './accounts.js';

const SECRET = process.env.SECRET;
if (!SECRET) throw new Error('Set SECRET');
const db = new DatabaseSync(process.env.DB_PATH || 'mirro.db');
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
db.exec('CREATE TABLE IF NOT EXISTS updates(seq INTEGER PRIMARY KEY, board TEXT, data BLOB); CREATE INDEX IF NOT EXISTS ub ON updates(board)');
const insert = db.prepare('INSERT INTO updates(board,data) VALUES(?,?)');
const select = db.prepare('SELECT data FROM updates WHERE board=? ORDER BY seq');
const remove = db.prepare('DELETE FROM updates WHERE board=?');

const mac = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const sign = p => { const b = Buffer.from(JSON.stringify(p)).toString('base64url'); return `${b}.${mac(b)}`; };
const accounts = createAccounts(db);
function open(token) {
  const [b, s = ''] = String(token).split('.');
  const good = Buffer.from(mac(b)), given = Buffer.from(s);
  if (given.length !== good.length || !crypto.timingSafeEqual(given, good)) return null;
  const p = JSON.parse(Buffer.from(b, 'base64url'));
  return p.exp > Date.now() ? p : null;
}
// Account tokens take their role from the database on every check. Eval tokens carry it.
function verify(token, board) {
  const p = open(token);
  if (!p || p.board !== board) return null;
  if (!p.uid) return p;
  const role = accounts.roleOf(board, p.uid);
  return role ? { ...p, role } : null;
}

// Replace a board's update log with one snapshot, atomically.
function compact(board, document) {
  db.exec('BEGIN');
  try {
    remove.run(board);
    insert.run(board, Buffer.from(Y.encodeStateAsUpdate(document)));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const sync = Server.configure({
  quiet: true,
  async onAuthenticate({ token, documentName, connection }) {
    const user = verify(token, documentName);
    if (!user) throw new Error('unauthorized');
    if (!['owner', 'editor'].includes(user.role)) connection.readOnly = true;
    return { user };
  },
  async onLoadDocument({ document, documentName }) {
    const rows = select.all(documentName);
    for (const r of rows) Y.applyUpdate(document, r.data);
    if (rows.length > 500) compact(documentName, document);
    // Attached after loading, so stored updates are not saved twice.
    let pending = 0;
    document.on('update', u => {
      insert.run(documentName, Buffer.from(u));
      if (++pending >= 500) { compact(documentName, document); pending = 0; }
    });
  },
});

const TYPES = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'];
const NUMS = ['x', 'y', 'w', 'h'];
const valid = b => (!('type' in b) || TYPES.includes(b.type)) &&
  NUMS.every(k => !(k in b) || Number.isFinite(b[k])) &&
  (!('text' in b) || typeof b.text === 'string');

function write(obj, body) {
  for (const k of [...NUMS, 'type']) if (k in body) obj.set(k, body[k]);
  if ('text' in body) {
    const t = obj.get('text');
    t.delete(0, t.length);
    t.insert(0, body.text);
  }
}
// Keep a board loaded between REST calls; release it after a minute idle.
const live = new Map();
async function withDoc(board, fn) {
  let entry = live.get(board);
  if (!entry) live.set(board, entry = { conn: sync.openDirectConnection(board) });
  clearTimeout(entry.timer);
  entry.timer = setTimeout(async () => {
    live.delete(board);
    await (await entry.conn).disconnect();
  }, 60000).unref();
  const conn = await entry.conn;
  let out;
  await conn.transact(doc => { out = fn(doc.getMap('objects'), doc); });
  return out;
}
const route = (roles, fn) => async (req, res) => {
  const user = verify(req.headers.authorization?.replace(/^Bearer /, ''), req.params.board);
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  if (!roles.includes(user.role)) return res.status(403).json({ error: 'forbidden' });
  try { await fn(req, res); } catch (e) { console.error(e); res.status(500).json({ error: 'server error' }); }
};

const app = express();
app.set('trust proxy', 1); // so rate limits see the visitor's IP behind the host's proxy
app.use(express.json({ limit: '1mb' }), express.static('public'));

if (process.env.EVAL_HOOKS === '1') app.post('/api/eval/session', (req, res) => {
  const board = crypto.randomUUID();
  const out = { board_id: board };
  for (const role of ['owner', 'editor', 'commenter', 'viewer'])
    out[`${role}_token`] = sign({ board, role, user: role, exp: Date.now() + 7 * 864e5 });
  res.json(out);
});

app.get('/api/boards/:board/objects', route(['owner', 'editor', 'commenter', 'viewer'], async (req, res) => {
  const objects = await withDoc(req.params.board, m => [...m].map(([id, o]) => ({ id, ...o.toJSON() })));
  res.json({ objects });
}));
app.post('/api/boards/:board/objects', route(['owner', 'editor'], async (req, res) => {
  const body = req.body || {};
  if (!body.type || !valid(body)) return res.status(400).json({ error: 'invalid object' });
  const id = crypto.randomUUID();
  await withDoc(req.params.board, m => {
    const o = new Y.Map();
    m.set(id, o);
    o.set('text', new Y.Text());
    write(o, { x: 0, y: 0, w: 160, h: 120, ...body });
  });
  res.status(201).json({ id });
}));
app.patch('/api/boards/:board/objects/:id', route(['owner', 'editor'], async (req, res) => {
  if (!valid(req.body || {})) return res.status(400).json({ error: 'invalid fields' });
  const found = await withDoc(req.params.board, m => {
    const o = m.get(req.params.id);
    if (o) write(o, req.body);
    return !!o;
  });
  res.status(found ? 200 : 404).json(found ? { id: req.params.id } : { error: 'not found' });
}));

const auth = accounts.mount({ app, sign, open, kick: board => sync.closeConnections(board) });
mountCollab({ app, db, route, withDoc, auth }).setReader(req => verify(req.headers.authorization?.replace(/^Bearer /, ''), req.params.board));
mountAI({ app, db, route, withDoc });

if (process.env.SEED_DEMO === '1') await accounts.seed();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/sync' });
wss.on('connection', (ws, req) => sync.handleConnection(ws, req));
server.listen(process.env.PORT || 3000, () => console.log('Mirro listening'));
