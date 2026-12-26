import assert from 'node:assert';
import http from 'node:http';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';

const env = { ...process.env, SECRET: 'test', EVAL_HOOKS: '1', PORT: '3999', GEMINI_API_KEY: 'stub', GEMINI_URL: 'http://localhost:3998', DB_PATH: ':memory:' };
const reply = { nodes: [{ key: 'a', label: 'API' }, { key: 'b', label: 'DB' }], edges: [{ from: 'a', to: 'b' }] };
const stub = http.createServer((_, res) => res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }))).listen(3998);
const server = spawn('node', ['start.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => server.stdout.once('data', r));
const base = 'http://localhost:3999';
const wait = () => new Promise(r => setTimeout(r, 800));
try {
  const s = await (await fetch(base + '/api/eval/session', { method: 'POST' })).json();
  const url = `${base}/api/boards/${s.board_id}/objects`;
  const call = (role, method = 'GET', body, path = '') => fetch(url + path, {
    method, headers: { authorization: `Bearer ${s[role + '_token']}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body) });
  const clients = ['owner', 'editor', 'viewer'].map(role => {
    const doc = new Y.Doc();
    const websocketProvider = new HocuspocusProviderWebsocket({ url: 'ws://localhost:3999/sync', WebSocketPolyfill: WebSocket });
    const provider = new HocuspocusProvider({ websocketProvider, name: s.board_id, token: s[role + '_token'], document: doc });
    provider.attach?.();
    return { doc, provider, websocketProvider };
  });
  await wait();
  const made = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    call(i % 2 ? 'owner' : 'editor', 'POST', { type: 'sticky', x: i, y: 0, w: 1, h: 1, text: 'n' + i })));
  assert(made.every(r => r.status === 201));
  const { id } = await made[0].json();
  assert.equal((await call('viewer', 'POST', { type: 'rect' })).status, 403);
  assert.equal((await call('commenter', 'PATCH', { x: 5 }, '/' + id)).status, 403);
  await wait();
  for (const c of clients) assert.equal(c.doc.getMap('objects').size, 30, 'live sync');
  clients[2].doc.getMap('objects').set('forged', new Y.Map());
  await wait();
  assert.equal((await (await call('owner')).json()).objects.length, 30, 'viewer socket is read-only');
  const ai = (path, body) => fetch(`${base}/api/boards/${s.board_id}/ai${path}`, { method: 'POST',
    headers: { authorization: `Bearer ${s.editor_token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { job_id } = await (await ai('', { kind: 'diagram', prompt: 'x' })).json();
  await wait(); await wait();
  assert.equal(clients[0].doc.getMap('objects').size, 33, 'diagram synced');
  assert((await ai(`/${job_id}/undo`)).ok);
  await wait();
  assert.equal(clients[0].doc.getMap('objects').size, 30, 'AI undo synced');
  console.log('PASS: live sync, 30 concurrent writes, role checks, AI diagram and undo');
  clients.forEach(c => { c.provider.destroy(); c.websocketProvider.destroy(); });
} finally { server.kill(); stub.close(); }
process.exit(0);
