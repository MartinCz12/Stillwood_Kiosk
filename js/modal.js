// Stillwood Mini Pantry – one pop-up for every message and question (guest kiosk and owner screen).
//   sw.alert({ title, text, tone, image })                 → Promise, resolves when closed
//     image (optional): { src, alt } — shown large instead of the icon (e.g. a payment QR code)
//   sw.confirm({ title, text, ok, cancel, danger, tone })  → Promise<boolean>, true only on the OK button
// tone: 'info' | 'success' | 'warning' | 'danger'. Pop-ups wait in line; the same message never stacks up.
(function () {
  const sw = window.sw;
  const box = document.createElement('dialog');
  box.className = 'sw-modal';
  document.body.appendChild(box);

  const ICONS = {
    info: 'fa-circle-info',
    success: 'fa-circle-check',
    warning: 'fa-triangle-exclamation',
    danger: 'fa-circle-exclamation'
  };
  let queue = Promise.resolve();
  const waiting = [];   // messages shown or waiting

  function show(opts) {
    const tone = ICONS[opts.tone] ? opts.tone : 'info';
    return new Promise(function (resolve) {
      box.className = 'sw-modal ' + tone + (opts.image ? ' has-image' : '');
      box.innerHTML = `
        <div class="sw-modal-body">
          ${opts.image ? '' : `<span class="sw-modal-ico"><i class="fa-solid ${ICONS[tone]}"></i></span>`}
          ${opts.title ? `<h2>${sw.esc(opts.title)}</h2>` : ''}
          ${opts.image ? `<img class="sw-modal-img" src="${sw.esc(opts.image.src)}" alt="${sw.esc(opts.image.alt || '')}">` : ''}
          ${opts.text ? `<p>${sw.esc(opts.text)}</p>` : ''}
          <div class="sw-modal-acts">
            ${opts.cancel ? `<wa-button class="sw-ghost" data-answer="no">${sw.esc(opts.cancel)}</wa-button>` : ''}
            <wa-button class="sw-primary${opts.danger ? ' danger' : ''}" data-answer="yes">${sw.esc(opts.ok || 'OK')}</wa-button>
          </div>
        </div>`;

      function done(answer) {
        box.removeEventListener('click', onClick);
        box.removeEventListener('close', onClose);
        if (box.open) box.close();
        resolve(answer);
      }
      function onClick(e) {
        const el = e.target.closest('[data-answer]');
        if (el) done(el.dataset.answer === 'yes');
      }
      function onClose() { done(false); }   // Esc key

      box.addEventListener('click', onClick);
      box.addEventListener('close', onClose);
      box.showModal();
    });
  }

  function inLine(opts) {
    const key = (opts.cancel ? 'ask|' : 'say|') + (opts.title || '') + '|' + (opts.text || '');
    if (!opts.cancel && waiting.indexOf(key) !== -1) return Promise.resolve(false);
    waiting.push(key);
    const next = queue.then(function () { return show(opts); });
    queue = next.catch(function () {}).then(function () {
      waiting.splice(waiting.indexOf(key), 1);
    });
    return next;
  }

  sw.alert = function (opts) {
    return inLine(Object.assign({ ok: 'OK' }, opts));
  };

  sw.confirm = function (opts) {
    return inLine(Object.assign({ ok: 'Yes', cancel: 'Cancel', tone: 'warning' }, opts));
  };
})();
