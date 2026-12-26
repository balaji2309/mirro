export function initPanels({ board, token, role, doc, picked, objects, redraw }) {
  const $ = id => document.getElementById(id), panel = $('panel');
  const session = localStorage.getItem('session');
  let mode = null, comments = [], mentionable = [];
  async function api(path, body, auth = token) {
    const res = await fetch('/api' + path, { method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) { $('progress').textContent = data.error; throw new Error(data.error); }
    return data;
  }
  const el = (tag, text = '', onclick) => Object.assign(document.createElement(tag), { textContent: text, onclick });
  const commented = new Set();
  async function load() {
    ({ comments, mentionable } = await api(`/boards/${board}/comments`));
    commented.clear(); comments.forEach(c => commented.add(c.object));
    redraw(); if (mode === 'comments') show();
  }
  async function show() {
    panel.hidden = !mode;
    if (mode === 'comments') {
      const id = [...picked][0];
      const draft = panel.querySelector('input')?.value || '';
      panel.replaceChildren(el('h3', 'Comments'));
      if (!id) return panel.append(el('p', 'Select an object to see its thread.'));
      for (const c of comments.filter(c => c.object === id)) panel.append(el('p', `${c.author}: ${c.text}`));
      if (role === 'viewer') return;
      const input = Object.assign(el('input'), { value: draft, placeholder: 'Comment, @name to mention', maxLength: 1000 });
      const send = async () => { const text = input.value.trim(); if (!text) return; input.value = ''; await api(`/boards/${board}/comments`, { object: id, text }); };
      input.onkeydown = e => { if (e.key === 'Enter') send(); };
      panel.append(input, el('button', 'Post', send), el('small', mentionable.map(n => '@' + n).join(' ')));
    } else if (mode === 'versions') {
      const { versions } = await api(`/boards/${board}/versions`);
      panel.replaceChildren(el('h3', 'Version history'));
      const editor = role === 'owner' || role === 'editor';
      if (editor) panel.append(el('button', 'Save checkpoint', async () => {
        const name = await modal('Checkpoint name');
        if (name) { await api(`/boards/${board}/versions`, { name }); show(); }
      }));
      for (const v of versions) {
        const row = el('p', `${v.name}, ${new Date(v.at).toLocaleString()} `);
        if (editor) row.append(el('button', 'Restore', async () => { await api(`/boards/${board}/versions/${v.id}/restore`, {}); show(); }));
        panel.append(row);
      }
    } else if (mode === 'alerts') {
      const { notifications } = await api('/notifications', null, session);
      panel.replaceChildren(el('h3', 'Notifications'), ...notifications.map(n => el('p', n.text)));
      await api('/notifications/read', {}, session); $('alerts').textContent = 'Alerts';
    }
  }
  for (const name of ['comments', 'versions', 'alerts']) $(name).onclick = () => { mode = mode === name ? null : name; panel.replaceChildren(); show(); };
  $('alerts').hidden = !session;
  const poll = async () => {
    if (!session) return;
    const { notifications } = await api('/notifications', null, session);
    const n = notifications.filter(x => !x.seen).length;
    $('alerts').textContent = n ? `Alerts (${n})` : 'Alerts';
  };
  setInterval(() => poll().catch(() => {}), 20000); poll().catch(() => {});
  doc.getMap('meta').observe(() => load());
  load();
  let last = '';
  return { commented, selection: () => { const id = [...picked].join(); if (id !== last) { last = id; if (mode === 'comments') { panel.replaceChildren(); show(); } } } };
}
