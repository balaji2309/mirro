// A small modal. Resolves to the entered value, or null if cancelled.
function modal(title, { value = '', options } = {}) {
  return new Promise(done => {
    const d = document.createElement('dialog');
    d.innerHTML = '<form method="dialog"><h3></h3><div class="row"><button value="">Cancel</button><button class="primary" value="ok">OK</button></div></form>';
    d.querySelector('h3').textContent = title;
    const field = document.createElement(options ? 'select' : 'input');
    for (const o of options || []) field.add(new Option(o));
    field.value = value;
    d.querySelector('h3').after(field);
    // Enter must confirm, not press the first (Cancel) button.
    field.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); d.close('ok'); } };
    d.onclose = () => { d.remove(); done(d.returnValue === 'ok' ? field.value : null); };
    document.body.append(d);
    d.showModal();
  });
}
