import crypto from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(crypto.scrypt);
const RANK = { viewer: 1, commenter: 2, editor: 3, owner: 4 };
const DAY = 864e5;

export function createAccounts(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT, salt TEXT, hash TEXT);
    CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE IF NOT EXISTS ws_members(ws TEXT, uid TEXT, role TEXT, PRIMARY KEY(ws,uid));
    CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY, ws TEXT, name TEXT);
    CREATE TABLE IF NOT EXISTS board_members(board TEXT, uid TEXT, role TEXT, PRIMARY KEY(board,uid));
    CREATE TABLE IF NOT EXISTS links(token TEXT PRIMARY KEY, board TEXT, role TEXT);`);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  // Highest of the workspace role and any role granted on this board by a link.
  const roleOf = (board, uid) => [
    get('SELECT m.role FROM boards b JOIN ws_members m ON m.ws=b.ws WHERE b.id=? AND m.uid=?', board, uid)?.role,
    get('SELECT role FROM board_members WHERE board=? AND uid=?', board, uid)?.role,
  ].filter(Boolean).sort((a, b) => RANK[b] - RANK[a])[0];

  function mount({ app, sign, open, kick }) {
    const hits = new Map();
    setInterval(() => hits.clear(), 60000).unref();
    const limit = (req, res, next) => {
      hits.set(req.ip, (hits.get(req.ip) || 0) + 1);
      hits.get(req.ip) > 20 ? res.status(429).json({ error: 'Too many attempts, wait a minute' }) : next();
    };
    const fail = (res, code, error) => res.status(code).json({ error });
    const session = user => ({ name: user.name, session: sign({ kind: 'session', uid: user.id, exp: Date.now() + 7 * DAY }) });
    const auth = fn => (req, res) => {
      const p = open(req.headers.authorization?.replace(/^Bearer /, ''));
      return p?.kind === 'session' ? fn(req, res, p.uid) : fail(res, 401, 'Log in first');
    };
    const str = v => typeof v === 'string' ? v.trim().slice(0, 100) : '';

    app.post('/api/signup', limit, async (req, res) => {
      const b = req.body || {}, email = str(b.email).toLowerCase(), name = str(b.name), password = String(b.password || '');
      if (!email.includes('@') || !name || password.length < 8) return fail(res, 400, 'Name, email and an 8+ character password are required');
      const salt = crypto.randomBytes(16).toString('hex'), id = crypto.randomUUID();
      const hash = (await scrypt(password, salt, 64)).toString('hex');
      if (get('SELECT 1 FROM users WHERE email=?', email)) return fail(res, 409, 'Email already registered');
      run('INSERT INTO users VALUES(?,?,?,?,?)', id, email, name, salt, hash);
      res.status(201).json(session({ id, name }));
    });
    app.post('/api/login', limit, async (req, res) => {
      const b = req.body || {}, u = get('SELECT * FROM users WHERE email=?', str(b.email).toLowerCase());
      const hash = u && await scrypt(String(b.password || ''), u.salt, 64);
      if (!u || !crypto.timingSafeEqual(hash, Buffer.from(u.hash, 'hex'))) return fail(res, 401, 'Wrong email or password');
      res.json(session(u));
    });

    app.get('/api/home', auth((req, res, uid) => {
      const workspaces = all('SELECT w.id, w.name, m.role FROM workspaces w JOIN ws_members m ON m.ws=w.id WHERE m.uid=?', uid)
        .map(w => ({ ...w, boards: all('SELECT id, name FROM boards WHERE ws=?', w.id),
          members: all('SELECT u.id, u.name, u.email, m.role FROM ws_members m JOIN users u ON u.id=m.uid WHERE m.ws=?', w.id) }));
      const shared = all('SELECT b.id, b.name, m.role FROM board_members m JOIN boards b ON b.id=m.board WHERE m.uid=?', uid);
      res.json({ workspaces, shared });
    }));
    app.post('/api/workspaces', auth((req, res, uid) => {
      const id = crypto.randomUUID(), name = str(req.body?.name);
      if (!name) return fail(res, 400, 'Name required');
      run('INSERT INTO workspaces VALUES(?,?)', id, name);
      run('INSERT INTO ws_members VALUES(?,?,?)', id, uid, 'owner');
      res.status(201).json({ id });
    }));
    const wsRole = (ws, uid) => get('SELECT role FROM ws_members WHERE ws=? AND uid=?', ws, uid)?.role;
    app.post('/api/workspaces/:ws/boards', auth((req, res, uid) => {
      if (!(RANK[wsRole(req.params.ws, uid)] >= RANK.editor)) return fail(res, 403, 'Editors and owners only');
      const id = crypto.randomUUID(), name = str(req.body?.name);
      if (!name) return fail(res, 400, 'Name required');
      run('INSERT INTO boards VALUES(?,?,?)', id, req.params.ws, name);
      res.status(201).json({ id });
    }));
    // Add, change or (role "none") remove a workspace member.
    app.put('/api/workspaces/:ws/members', auth((req, res, uid) => {
      const { ws } = req.params, role = req.body?.role;
      if (wsRole(ws, uid) !== 'owner') return fail(res, 403, 'Owners only');
      if (role !== 'none' && !Object.hasOwn(RANK, role)) return fail(res, 400, 'Unknown role');
      const user = get('SELECT id FROM users WHERE email=?', str(req.body?.email).toLowerCase());
      if (!user) return fail(res, 404, 'That person has not signed up yet');
      if (wsRole(ws, user.id) === 'owner' && role !== 'owner' &&
          get("SELECT COUNT(*) n FROM ws_members WHERE ws=? AND role='owner'", ws).n === 1)
        return fail(res, 409, 'A workspace needs one owner');
      if (role === 'none') {
        run('DELETE FROM ws_members WHERE ws=? AND uid=?', ws, user.id);
        run('DELETE FROM board_members WHERE uid=? AND board IN (SELECT id FROM boards WHERE ws=?)', user.id, ws);
      } else run('INSERT OR REPLACE INTO ws_members VALUES(?,?,?)', ws, user.id, role);
      for (const b of all('SELECT id FROM boards WHERE ws=?', ws)) kick(b.id);
      res.json({ ok: true });
    }));

    app.post('/api/boards/:board/token', auth((req, res, uid) => {
      const { board } = req.params, role = roleOf(board, uid);
      if (!role) return fail(res, 403, 'No access to this board');
      const { name } = get('SELECT name FROM users WHERE id=?', uid);
      res.json({ token: sign({ board, uid, name, user: uid, role, exp: Date.now() + DAY }) });
    }));
    app.post('/api/boards/:board/links', auth((req, res, uid) => {
      const { board } = req.params, role = req.body?.role;
      if (roleOf(board, uid) !== 'owner') return fail(res, 403, 'Owners only');
      if (!['viewer', 'commenter', 'editor'].includes(role)) return fail(res, 400, 'Unknown role');
      const token = crypto.randomBytes(24).toString('base64url');
      run('INSERT INTO links VALUES(?,?,?)', token, board, role);
      res.status(201).json({ token });
    }));
    // Turns off every link for the board and removes everyone who joined by one.
    app.delete('/api/boards/:board/links', auth((req, res, uid) => {
      const { board } = req.params;
      if (roleOf(board, uid) !== 'owner') return fail(res, 403, 'Owners only');
      run('DELETE FROM links WHERE board=?', board);
      run('DELETE FROM board_members WHERE board=?', board);
      kick(board);
      res.json({ ok: true });
    }));
    app.post('/api/join', auth((req, res, uid) => {
      const link = get('SELECT * FROM links WHERE token=?', str(req.body?.token));
      if (!link) return fail(res, 404, 'This link no longer works');
      const old = get('SELECT role FROM board_members WHERE board=? AND uid=?', link.board, uid)?.role;
      if (!(RANK[old] >= RANK[link.role])) run('INSERT OR REPLACE INTO board_members VALUES(?,?,?)', link.board, uid, link.role);
      res.json({ board: link.board });
    }));
    return auth;
  }
  // Public demo logins. Roles are reset on every start.
  async function seed() {
    run('INSERT OR IGNORE INTO workspaces VALUES(?,?)', 'demo', 'Demo workspace');
    run('INSERT OR IGNORE INTO boards VALUES(?,?,?)', 'demo-board', 'demo', 'Demo board');
    for (const role of Object.keys(RANK)) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = (await scrypt('mirro-demo-2026', salt, 64)).toString('hex');
      run('INSERT OR IGNORE INTO users VALUES(?,?,?,?,?)', `demo-${role}`, `${role}@demo.mirro`, `Demo ${role}`, salt, hash);
      run('INSERT OR REPLACE INTO ws_members VALUES(?,?,?)', 'demo', `demo-${role}`, role);
    }
  }
  return { roleOf, mount, seed };
}
