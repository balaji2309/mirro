import * as Y from 'yjs';
import { initPanels } from './panels.js';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { IndexeddbPersistence } from 'y-indexeddb';

const q = new URLSearchParams(location.hash.slice(1));
const board = q.get('board'), token = q.get('token');
const $ = id => document.getElementById(id);
if (!board || !token) location.replace('/home.html' + location.hash);
else start();

function start() {
  const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
  const role = claims.role;
  const canEdit = role === 'owner' || role === 'editor';
  const doc = new Y.Doc(), objects = doc.getMap('objects');
  new IndexeddbPersistence(`${board}:${claims.user}:${role}`, doc);
  const provider = new HocuspocusProvider({
    url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/sync`,
    name: board, token, document: doc,
    onStatus: ({ status }) => {
      $('status').textContent = `${status === 'connected' ? 'Online' : 'Offline'}, ${role}`;
      $('status').classList.toggle('on', status === 'connected');
    },
  });
  const undo = new Y.UndoManager(objects);
  const view = { x: 0, y: 0, z: 1 }, els = new Map(), picked = new Set();
  const world = $('world'), stage = $('stage'), handle = $('handle');
  const point = e => ({ x: (e.clientX - view.x) / view.z, y: (e.clientY - view.y) / view.z });
  const COLORS = ['#ffe27a', '#ffc2d4', '#bfe3ff', '#c9f2c7', '#e3d1ff', '#ffffff'];
  let tool = 'select', color = COLORS[0], from = null, drag = null;

  for (const [name, label] of [['select', '↖ Select'], ['sticky', '🗒 Sticky'], ['rect', '▭ Box'], ['ellipse', '◯ Ellipse'], ['text', 'T Text'], ['connector', '╱ Connect'], ['frame', '⬚ Frame']]) {
    const t = document.createElement('button');
    t.textContent = label; t.dataset.tool = name; t.disabled = !canEdit && name !== 'select';
    t.onclick = () => setTool(name);
    $('tools').append(t);
  }
  for (const c of COLORS) {
    const s = document.createElement('button');
    s.className = 'swatch'; s.style.background = c; s.title = 'Colour ' + c; s.disabled = !canEdit;
    s.onclick = () => {
      color = c;
      doc.transact(() => picked.forEach(id => objects.get(id)?.set('color', c)));
      document.querySelectorAll('.swatch').forEach(x => x.classList.toggle('active', x === s));
    };
    $('tools').append(s);
  }
  function setTool(name) {
    tool = name; from = null;
    document.querySelectorAll('[data-tool]').forEach(t => t.classList.toggle('active', t.dataset.tool === name));
  }
  function add(type, fields) {
    const id = crypto.randomUUID(), o = new Y.Map();
    doc.transact(() => {
      objects.set(id, o);
      Object.entries({ type, x: 0, y: 0, w: 160, h: 120, ...fields, text: new Y.Text() }).forEach(([k, v]) => o.set(k, v));
    });
    return id;
  }
  function remove() {
    if (!canEdit) return;
    doc.transact(() => {
      picked.forEach(id => objects.delete(id));
      for (const [id, o] of objects) if (picked.has(o.get('from')) || picked.has(o.get('to'))) objects.delete(id);
    });
    picked.clear(); render();
  }
  function write(el, o) { // apply only the changed span, so concurrent typing merges
    const t = o.get('text'), a = t.toString(), b = el.value;
    let s = 0, e = 0;
    while (s < a.length && a[s] === b[s]) s++;
    while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
    doc.transact(() => { t.delete(s, a.length - s - e); t.insert(s, b.slice(s, b.length - e)); });
  }
  let panels, frame = 0;
  const schedule = () => { frame ||= requestAnimationFrame(() => { frame = 0; render(); }); };
  function geometry(o) {
    let x = o.get('x'), y = o.get('y'), w = o.get('w'), h = o.get('h'), turn = 0;
    if (o.get('type') === 'connector') {
      if (o.get('from')) {
        const a = objects.get(o.get('from')), b = objects.get(o.get('to'));
        if (!a || !b) return null;
        x = a.get('x') + a.get('w') / 2; y = a.get('y') + a.get('h') / 2;
        w = b.get('x') + b.get('w') / 2 - x; h = b.get('y') + b.get('h') / 2 - y;
      }
      const box = [Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)];
      turn = Math.atan2(h, w); w = Math.hypot(w, h); y -= 1.5; h = 3;
      return { x, y, w, h, turn, box };
    }
    return { x, y, w, h, turn, box: [x, y, x + w, y + h] };
  }
  function render() {
    // Only objects near the viewport get DOM nodes.
    const left = (-view.x - 200) / view.z, top = (-view.y - 200) / view.z;
    const right = (innerWidth - view.x + 200) / view.z, bottom = (innerHeight - view.y + 200) / view.z;
    for (const id of picked) if (!objects.has(id)) picked.delete(id);
    const shown = new Set();
    world.classList.toggle('far', view.z < 0.4);
    for (const [id, o] of objects) {
      const g = geometry(o);
      if (!g || g.box[2] < left || g.box[0] > right || g.box[3] < top || g.box[1] > bottom) continue;
      shown.add(id);
      let el = els.get(id);
      if (!el) {
        el = document.createElement('textarea');
        el.dataset.id = id; el.readOnly = true; el.spellcheck = false;
        el.oninput = () => write(el, objects.get(id));
        el.ondblclick = () => { if (canEdit) { el.readOnly = false; el.focus(); } };
        el.onblur = () => { el.readOnly = true; undo.stopCapturing(); };
        els.set(id, el); world.append(el);
      }
      const type = o.get('type');
      el.className = type + (picked.has(id) ? ' picked' : '') + (panels?.commented.has(id) ? ' commented' : '');
      Object.assign(el.style, { left: g.x + 'px', top: g.y + 'px', width: g.w + 'px', height: g.h + 'px',
        transform: g.turn ? `rotate(${g.turn}rad)` : '', background: type === 'connector' ? '' : o.get('color') || (type === 'sticky' ? COLORS[0] : '') });
      const text = o.get('text').toString();
      if (el.value !== text) el.value = text;
    }
    for (const [id, el] of els) if (!shown.has(id)) { el.remove(); els.delete(id); }
    const one = picked.size === 1 && objects.get([...picked][0]);
    handle.hidden = !canEdit || !one || one.get('type') === 'connector';
    if (!handle.hidden) { handle.style.left = one.get('x') + one.get('w') + 'px'; handle.style.top = one.get('y') + one.get('h') + 'px'; }
    panels?.selection();
  }
  objects.observeDeep(render);

  function move() {
    world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
    stage.style.backgroundPosition = `${view.x}px ${view.y}px`;
    stage.style.backgroundSize = `${24 * view.z}px ${24 * view.z}px`;
    $('zoom').textContent = Math.round(view.z * 100) + '%';
    schedule();
  }
  stage.onpointerdown = e => {
    const id = e.target.dataset.id, p = point(e), o = id && objects.get(id);
    if (e.target.readOnly === false) return; // typing
    e.preventDefault(); document.activeElement.blur();
    if (e.target === handle) {
      const [key] = picked;
      drag = { resize: key, p, w: objects.get(key).get('w'), h: objects.get(key).get('h') };
      return;
    }
    if (tool === 'connector') {
      if (!id || o.get('type') === 'connector') return;
      if (!from) { from = id; picked.clear(); picked.add(id); render(); return; }
      if (from !== id) add('connector', { from, to: id });
      picked.clear(); setTool('select'); render(); return;
    }
    if (tool !== 'select') {
      const size = tool === 'frame' ? { w: 420, h: 300 } : {};
      const made = add(tool, { x: p.x, y: p.y, ...size, ...(tool === 'sticky' ? { color } : {}) });
      picked.clear(); picked.add(made); setTool('select'); render(); return;
    }
    if (!id) { picked.clear(); render(); drag = { pan: true, sx: e.clientX, sy: e.clientY, x: view.x, y: view.y }; return; }
    if (e.shiftKey) { picked.has(id) ? picked.delete(id) : picked.add(id); render(); return; }
    if (!picked.has(id)) { picked.clear(); picked.add(id); }
    render();
    if (!canEdit) return;
    const moving = new Set(picked);
    for (const key of picked) { // a frame carries whatever sits inside it
      const f = objects.get(key);
      if (f.get('type') !== 'frame') continue;
      for (const [k, n] of objects)
        if (n.get('x') >= f.get('x') && n.get('y') >= f.get('y') && n.get('x') + n.get('w') <= f.get('x') + f.get('w') && n.get('y') + n.get('h') <= f.get('y') + f.get('h')) moving.add(k);
    }
    drag = { p, items: [...moving].map(k => [k, objects.get(k).get('x'), objects.get(k).get('y')]) };
  };
  // Double-click reaches the textarea because pointerdown only cancels text selection.
  addEventListener('pointermove', e => {
    const p = point(e);
    provider.setAwarenessField('cursor', { ...p, name: claims.name || role });
    if (!drag) return;
    if (drag.pan) { view.x = drag.x + e.clientX - drag.sx; view.y = drag.y + e.clientY - drag.sy; return move(); }
    const dx = p.x - drag.p.x, dy = p.y - drag.p.y;
    doc.transact(() => {
      if (drag.resize) {
        const o = objects.get(drag.resize);
        o?.set('w', Math.max(40, drag.w + dx)); o?.set('h', Math.max(30, drag.h + dy));
      } else if (dx || dy) for (const [k, x, y] of drag.items) { const o = objects.get(k); o?.set('x', x + dx); o?.set('y', y + dy); }
    });
  });
  const stop = () => { if (drag) undo.stopCapturing(); drag = null; };
  addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
  function zoom(z, cx, cy) {
    const p = point({ clientX: cx, clientY: cy });
    view.z = Math.min(4, Math.max(0.1, z)); view.x = cx - p.x * view.z; view.y = cy - p.y * view.z; move();
  }
  stage.addEventListener('wheel', e => { e.preventDefault(); zoom(view.z * Math.exp(-e.deltaY / 500), e.clientX, e.clientY); }, { passive: false });
  addEventListener('keydown', e => {
    if (e.target.closest('dialog, textarea:not([readonly])')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? undo.redo() : undo.undo(); }
    if (e.key === 'Escape') setTool('select');
  });
  $('undo').onclick = () => undo.undo(); $('redo').onclick = () => undo.redo();
  $('delete').onclick = remove; $('zoom').onclick = () => zoom(1, innerWidth / 2, innerHeight / 2);
  for (const k of ['undo', 'redo', 'delete']) $(k).disabled = !canEdit;
  setTool('select');
  addEventListener('resize', schedule);
  panels = initPanels({ board, token, role, doc, picked, objects, redraw: schedule });
  $('share').hidden = role !== 'owner';
  $('share').onclick = async () => {
    const chosen = await modal('Share link role', { options: ['viewer', 'commenter', 'editor'] });
    if (!chosen) return;
    const res = await fetch(`/api/boards/${board}/links`, { method: 'POST',
      headers: { authorization: `Bearer ${localStorage.getItem('session')}`, 'content-type': 'application/json' }, body: JSON.stringify({ role: chosen }) });
    const data = await res.json();
    if (res.ok) modal('Copy this link', { value: `${location.origin}/home.html#join=${data.token}` });
    else $('progress').textContent = data.error;
  };

  const jobs = doc.getMap('jobs');
  const latest = () => [...jobs].sort((a, b) => b[1].at - a[1].at)[0];
  jobs.observe(() => {
    const [, job] = latest();
    $('progress').textContent = `AI ${job.state} ${job.note}`;
  });
  async function post(path, body) {
    const res = await fetch(`/api/boards/${board}/ai${path}`, { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) $('progress').textContent = (await res.json()).error;
  }
  for (const button of document.querySelectorAll('[data-ai]')) {
    button.disabled = !canEdit;
    button.onclick = async () => {
      const kind = button.dataset.ai;
      const text = kind === 'diagram' ? await modal('What should the diagram show?') : '';
      if (text !== null && (kind !== 'diagram' || text)) post('', { kind, ids: [...picked], prompt: text });
    };
  }
  $('aiundo').disabled = !canEdit;
  $('aiundo').onclick = () => {
    const done = [...jobs].filter(([, j]) => j.state === 'done').sort((a, b) => b[1].at - a[1].at)[0];
    if (done) post(`/${done[0]}/undo`);
  };
  provider.on('awarenessUpdate', ({ states }) => {
    $('cursors').replaceChildren(...states.filter(s => s.cursor && s.clientId !== doc.clientID).map(s => {
      const c = document.createElement('span');
      c.textContent = '▲ ' + s.cursor.name;
      c.style.left = s.cursor.x + 'px'; c.style.top = s.cursor.y + 'px';
      return c;
    }));
  });
}
