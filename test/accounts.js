import assert from 'node:assert';
import { spawn } from 'node:child_process';

const env = { ...process.env, SECRET: 'test', PORT: '3997', DB_PATH: ':memory:' };
const server = spawn('node', ['server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => server.stdout.once('data', r));
async function call(path, session, method = 'GET', body) {
  const r = await fetch('http://localhost:3997/api' + path, { method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${session}` }, body: body && JSON.stringify(body) });
  return { status: r.status, ...await r.json() };
}
try {
  const signup = name => call('/signup', '', 'POST', { name, email: `${name}@x.io`, password: 'password123' });
  const a = (await signup('ann')).session, b = (await signup('bob')).session;
  const ws = (await call('/workspaces', a, 'POST', { name: 'W' })).id;
  const board = (await call(`/workspaces/${ws}/boards`, a, 'POST', { name: 'B' })).id;
  assert.equal((await call(`/boards/${board}/token`, b, 'POST')).status, 403);
  const { token: link } = await call(`/boards/${board}/links`, a, 'POST', { role: 'viewer' });
  await call('/join', b, 'POST', { token: link });
  const viewer = (await call(`/boards/${board}/token`, b, 'POST')).token;
  const add = t => call(`/boards/${board}/objects`, t, 'POST', { type: 'rect' });
  assert.equal((await add(viewer)).status, 403);
  const member = role => call(`/workspaces/${ws}/members`, a, 'PUT', { email: 'bob@x.io', role });
  await member('editor');
  assert.equal((await add(viewer)).status, 201, 'promotion applies to the same token');
  await member('none');
  assert.equal((await add(viewer)).status, 401, 'removal revokes the token');
  assert.equal((await call('/home', viewer)).status, 401, 'board token is not a session');
  assert.equal((await call(`/workspaces/${ws}/members`, a, 'PUT', { email: 'ann@x.io', role: 'viewer' })).status, 409);
  console.log('PASS: signup, workspaces, share links, role changes');
} finally { server.kill(); }
