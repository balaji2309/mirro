import assert from 'node:assert';
import { spawn } from 'node:child_process';
const env = { ...process.env, SECRET: 'test', EVAL_HOOKS: '1', PORT: '3995', DB_PATH: ':memory:' };
const server = spawn('node', ['server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => server.stdout.once('data', r));
try {
  const base = 'http://localhost:3995/api';
  const s = await (await fetch(base + '/eval/session', { method: 'POST' })).json();
  const call = (role, path, method = 'GET', body) => fetch(`${base}/boards/${s.board_id}${path}`, { method,
    headers: { authorization: `Bearer ${s[role + '_token']}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const { id } = await (await call('owner', '/objects', 'POST', { type: 'sticky', text: 'v1' })).json();
  const v = await (await call('editor', '/versions', 'POST', { name: 'one' })).json();
  await call('editor', `/objects/${id}`, 'PATCH', { text: 'v2' });
  await call('editor', '/objects', 'POST', { type: 'rect' });
  assert.equal((await call('commenter', `/versions/${v.id}/restore`, 'POST')).status, 403);
  assert((await call('owner', `/versions/${v.id}/restore`, 'POST')).ok);
  const { objects } = await (await call('viewer', '/objects')).json();
  assert.deepEqual(objects.map(o => o.text), ['v1']);
  const note = { object: id, text: 'hi @ann' };
  assert.equal((await call('commenter', '/comments', 'POST', note)).status, 201);
  assert.equal((await call('viewer', '/comments', 'POST', note)).status, 403);
  console.log('PASS: versions, restore, comment roles');
} finally { server.kill(); }
