// Stillwood Mini Pantry – guest kiosk.
// Guests pick items, see the total, their order code and the payment QR codes,
// pay (with the code in the payment note), then tap "I've paid". Only then is
// the order saved (and stock taken off) under that same code. The guest sends
// the payment screenshot with the code in Airbnb chat, and the owner marks the
// order paid after checking the proof.
(function () {
  const sw = window.sw;
  const app = document.getElementById('app');

  // Which condo unit this kiosk is for: the secret key in the link (?u=…).
  // No key = the unit the owner set as the plain link.
  const kioskKey = (new URLSearchParams(window.location.search).get('u') || '').trim();

  const state = {
    unit: null,        // { id, name } of this kiosk's unit
    categories: [],
    items: [],
    cart: {},          // item id -> qty
    cat: 'all',        // 'all' or a category id as text
    guestName: '',
    stage: 'shop',     // 'shop' | 'pay' | 'done'
    showCart: false,   // phone layout: order panel open
    working: false,    // checking stock or saving the order
    error: '',         // message shown in the cart
    payError: '',      // message shown on the pay screen
    paying: null,      // { ref, name, total, lines: [{ id, name, price, qty }] } while on the pay screen (not saved yet)
    placed: null,      // { ref, shownRef, total, shown, name } after "I've paid" saved the order
    heldRef: '',       // order code held for this guest before paying; kept after "Back to my order"
    search: ''         // item search text on the shop screen (not kept through a refresh)
  };
  let resetTimer = null;

  // Keep the guest's progress through a page refresh (same browser), for no longer than the auto-reset time
  const SAVE_KEY = 'stillwood-kiosk-' + (kioskKey || 'main');   // one saved order per unit link

  function saveState() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        savedAt: Date.now(),
        stage: state.stage,
        cart: state.cart,
        cat: state.cat,
        guestName: state.guestName,
        paying: state.paying,
        placed: state.placed,
        heldRef: state.heldRef
      }));
    } catch (e) { /* private browsing or storage full: carry on without saving */ }
  }

  function restoreState() {
    try {
      const keep = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      const maxAge = (sw.config.resetAfterMinutes || 10) * 60000;
      if (!keep || !keep.savedAt || Date.now() - keep.savedAt > maxAge) {
        localStorage.removeItem(SAVE_KEY);
        return;
      }
      state.stage = keep.stage === 'pay' || keep.stage === 'done' ? keep.stage : 'shop';
      state.cart = keep.cart || {};
      state.cat = keep.cat || 'all';
      state.guestName = keep.guestName || '';
      state.paying = keep.paying || null;
      state.placed = keep.placed || null;
      state.heldRef = keep.heldRef || '';
    } catch (e) { /* unreadable saved data: start fresh */ }
  }

  const itemById = function (id) { return state.items.find(function (i) { return i.id === id; }); };
  const cartLines = function () {
    return Object.entries(state.cart)
      .map(function (e) { return [Number(e[0]), e[1]]; })
      .filter(function (l) { return l[1] > 0 && itemById(l[0]); });
  };
  const cartCount = function () { return cartLines().reduce(function (s, l) { return s + l[1]; }, 0); };
  const cartTotal = function () { return cartLines().reduce(function (s, l) { return s + itemById(l[0]).price * l[1]; }, 0); };
  const shortName = function (name) { return name.split(' & ')[0]; };

  // ---------- Data ----------
  async function loadPantry() {
    const results = await Promise.all([
      sw.db.from('categories').select('id, name, icon, sort_order').order('sort_order'),
      // This unit's items with this unit's stock (the secret key picks the unit)
      sw.db.rpc('kiosk_items', { p_key: kioskKey || null })
    ]);
    if (results[0].error) throw results[0].error;
    if (results[1].error) throw results[1].error;

    state.categories = results[0].data;
    state.items = results[1].data.map(function (i) { return Object.assign({}, i, { price: Number(i.price) }); });

    // Keep the cart within what is actually on the shelf
    Object.keys(state.cart).forEach(function (id) {
      const item = itemById(Number(id));
      state.cart[id] = item ? Math.min(state.cart[id], item.stock) : 0;
    });
  }

  // ---------- Screens ----------
  function renderState(kind) {
    if (kind === 'loading') {
      app.innerHTML = '<div class="state"><wa-spinner></wa-spinner><p>Loading the pantry…</p></div>';
    } else if (kind === 'badlink') {
      app.innerHTML = '<div class="state"><wa-callout variant="warning" appearance="filled-outlined">' +
        '<i slot="icon" class="fa-solid fa-link-slash"></i>This pantry link is not working. Please message us in Airbnb chat and we will send the right one.' +
        '</wa-callout></div>';
    } else if (kind === 'setup') {
      app.innerHTML = '<div class="state"><wa-callout variant="warning" appearance="filled-outlined">' +
        '<i slot="icon" class="fa-solid fa-gear"></i>This kiosk is not set up yet. Add the Supabase project URL and anon key in js/config.js.' +
        '</wa-callout></div>';
    } else {
      app.innerHTML = '<div class="state"><wa-callout variant="danger" appearance="filled-outlined">' +
        '<i slot="icon" class="fa-solid fa-wifi"></i>We could not load the pantry. Please check the internet connection.' +
        '</wa-callout><wa-button class="sw-primary" data-action="retry"><i slot="start" class="fa-solid fa-rotate-right"></i>Try again</wa-button></div>';
    }
  }

  function renderItem(i) {
    const q = state.cart[i.id] || 0;
    const left = i.stock - q;
    return `<button class="item" data-add="${i.id}" ${left <= 0 ? 'disabled' : ''}>
      ${q ? `<span class="qty">${q}</span>` : ''}
      <span class="ico"><i class="fa-solid ${sw.esc(i.icon || 'fa-box')}"></i></span>
      <span class="nm"><b>${sw.esc(i.name)}</b><em>${sw.esc(i.unit_label)}</em></span>
      <span class="meta"><span class="price">${sw.peso(i.price)}</span><span>${i.stock === 0 ? 'Sold out' : left + ' left'}</span></span>
    </button>`;
  }

  function renderSection(c) {
    const items = state.items.filter(function (i) { return i.category_id === c.id; });
    if (!items.length) return '';
    return `<section class="sec">
      <h3><i class="fa-solid ${sw.esc(c.icon)}"></i>${sw.esc(c.name)}</h3>
      <div class="grid">${items.map(renderItem).join('')}</div>
    </section>`;
  }

  // Items on the shelf: a search looks through every category (item or category name);
  // otherwise the chosen category button decides what shows
  function renderShelf() {
    const text = state.search.trim();
    const q = text.toLowerCase();
    if (!q) {
      return state.categories
        .filter(function (c) { return state.cat === 'all' || String(c.id) === state.cat; })
        .map(renderSection)
        .join('');
    }
    const found = [];
    state.categories.forEach(function (c) {
      const catHit = c.name.toLowerCase().includes(q);
      state.items.forEach(function (i) {
        if (i.category_id === c.id && (catHit || i.name.toLowerCase().includes(q))) found.push(i);
      });
    });
    if (!found.length) {
      return `<p class="empty"><i class="fa-solid fa-magnifying-glass"></i><br>No items match "${sw.esc(text)}".</p>`;
    }
    return `<section class="sec">
      <h3><i class="fa-solid fa-magnifying-glass"></i>${found.length} match${found.length === 1 ? '' : 'es'} for "${sw.esc(text)}"</h3>
      <div class="grid">${found.map(renderItem).join('')}</div>
    </section>`;
  }

  function renderLine(l) {
    const i = itemById(l[0]);
    const q = l[1];
    return `<div class="line">
      <span>${sw.esc(i.name)}</span>
      <span class="step">
        <button data-dec="${i.id}" aria-label="Remove one ${sw.esc(i.name)}"><i class="fa-solid fa-minus"></i></button>
        <b>${q}</b>
        <button data-add="${i.id}" aria-label="Add one ${sw.esc(i.name)}" ${q >= i.stock ? 'disabled' : ''}><i class="fa-solid fa-plus"></i></button>
      </span>
      <span class="price">${sw.peso(i.price * q)}</span>
    </div>`;
  }

  function canPay() {
    return cartLines().length > 0 && state.guestName.trim().length > 0 && !state.working;
  }

  function renderShop() {
    const lines = cartLines();
    const total = cartTotal();
    const count = cartCount();

    app.innerHTML = `
      <div class="kiosk">
        <div class="shelf">
          <div class="find">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="search" id="itemSearch" placeholder="Search snacks, drinks, noodles…" autocomplete="off" enterkeyhint="search" aria-label="Search the pantry">
            <button type="button" class="find-clear" data-action="clear-search" aria-label="Clear search" ${state.search ? '' : 'hidden'}><i class="fa-solid fa-xmark"></i></button>
          </div>
          <nav class="chips${state.search.trim() ? ' muted' : ''}" aria-label="Categories">
            <button class="chip ${state.cat === 'all' ? 'on' : ''}" data-cat="all"><i class="fa-solid fa-border-all"></i>All</button>
            ${state.categories.map(function (c) {
              return `<button class="chip ${state.cat === String(c.id) ? 'on' : ''}" data-cat="${c.id}"><i class="fa-solid ${sw.esc(c.icon)}"></i>${sw.esc(shortName(c.name))}</button>`;
            }).join('')}
          </nav>
          <div id="shelfList">${renderShelf()}</div>
        </div>

        <button class="scrim ${state.showCart ? 'open' : ''}" data-action="close-cart" aria-label="Close order"></button>
        <aside class="cart ${state.showCart ? 'open' : ''}">
          <div class="cart-head">
            <h2>Your order</h2>
            <button class="close-cart" data-action="close-cart"><i class="fa-solid fa-xmark"></i>Close</button>
          </div>
          <div class="lines">
            ${lines.length ? lines.map(renderLine).join('') : '<p class="empty"><i class="fa-solid fa-basket-shopping"></i><br>Tap an item to add it.</p>'}
          </div>
          <div class="total"><span>Total</span><span>${sw.peso(total)}</span></div>
          <wa-input id="guestName" label="Last name on the booking" placeholder="e.g. Santos" maxlength="80" autocomplete="off"></wa-input>
          <wa-button class="sw-primary" id="toPay" ${canPay() ? '' : 'disabled'} ${state.working ? 'loading' : ''}>
            <i slot="start" class="fa-solid fa-qrcode"></i>Pay ${sw.peso(total)}
          </wa-button>
          ${lines.length ? '<wa-button class="sw-ghost" data-action="clear"><i slot="start" class="fa-solid fa-rotate-left"></i>Clear order</wa-button>' : ''}
        </aside>
      </div>

      <div class="mbar">
        <div><span>${count} item${count === 1 ? '' : 's'}</span><b>${sw.peso(total)}</b></div>
        <wa-button class="sw-primary" data-action="open-cart"><i slot="start" class="fa-solid fa-basket-shopping"></i>View order</wa-button>
      </div>`;

    const input = document.getElementById('guestName');
    input.value = state.guestName;
    input.addEventListener('input', function () {
      state.guestName = input.value || '';
      document.getElementById('toPay').disabled = !canPay();
      saveState();
    });

    const search = document.getElementById('itemSearch');
    search.value = state.search;
    search.addEventListener('input', function () {
      state.search = search.value || '';
      document.getElementById('shelfList').innerHTML = renderShelf();
      document.querySelector('.find-clear').hidden = !state.search;
      document.querySelector('.chips').classList.toggle('muted', Boolean(state.search.trim()));
    });
  }

  // Pay screen: nothing is saved yet
  function renderPay() {
    const p = state.paying;
    const qrs = (sw.config.paymentQrs || []).map(function (q, n) {
      return `<button type="button" class="qr" data-qr="${n}" aria-label="Show the ${sw.esc(q.label)} QR code bigger"><img src="${sw.esc(q.src)}" alt="${sw.esc(q.label)} payment QR code"><span>${sw.esc(q.label)}</span></button>`;
    }).join('');

    app.innerHTML = `
      <div class="pay">
        <section class="panel">
          <h2>Scan to pay ${sw.peso(p.total)}</h2>
          <div class="pay-code">
            <span>Your order code</span>
            <b class="ref">${sw.esc(p.ref)}</b>
            <small>Put this code in the payment note.</small>
          </div>
          <ol class="how">
            <li>Scan one of the payment QR codes below (tap a code to make it bigger).</li>
            <li>Pay exactly <b>${sw.peso(p.total)}</b> and put <b>${sw.esc(p.ref)}</b> in the payment note.</li>
            <li>When your payment has gone through, tap <b>I've paid</b>.</li>
          </ol>
          <div class="qrs">${qrs}</div>
          <div class="pay-acts">
            <wa-button class="sw-primary" data-action="paid" ${state.working ? 'loading' : ''}><i slot="start" class="fa-solid fa-check"></i>I've paid</wa-button>
            <wa-button class="sw-ghost" data-action="back" ${state.working ? 'disabled' : ''}><i slot="start" class="fa-solid fa-arrow-left"></i>Back to my order</wa-button>
          </div>
          <p class="note">Your order is saved only after you tap "I've paid".</p>
        </section>
        <section class="panel">
          <h2>Order summary</h2>
          <p class="note">For ${sw.esc(p.name)}</p>
          <div class="sum">
            ${p.lines.map(function (l) { return `<div><span>${l.qty}× ${sw.esc(l.name)}</span><span>${sw.peso(l.price * l.qty)}</span></div>`; }).join('')}
          </div>
          <div class="total"><span>Total</span><span>${sw.peso(p.total)}</span></div>
        </section>
      </div>`;
  }

  // Thank-you screen: the order is saved and waiting for the owner to check the proof
  function renderDone() {
    const p = state.placed;
    app.innerHTML = `
      <div class="done">
        <section class="panel">
          <div class="done-tick"><i class="fa-solid fa-heart"></i></div>
          <h2>Thank you, ${sw.esc(p.name)}!</h2>
          <p>Your order code is</p>
          <p class="ref big">${sw.esc(p.ref)}</p>
          <p>Please send this <b>payment screenshot</b> through <b>Airbnb chat</b> with this code. We'll confirm it shortly.</p>
          ${p.shownRef && p.ref !== p.shownRef ? `<p class="note">Your code changed from ${sw.esc(p.shownRef)} because that one was already used. Please use ${sw.esc(p.ref)} in Airbnb chat.</p>` : ''}
          ${p.total !== p.shown ? `<p class="note">Prices changed while you were paying. The saved total is ${sw.peso(p.total)}; we'll sort out any difference in Airbnb chat.</p>` : ''}
          <wa-button class="sw-primary" data-action="finish"><i slot="start" class="fa-solid fa-check"></i>Done, back to pantry</wa-button>
        </section>
      </div>`;
  }

  function render() {
    if (state.stage === 'pay' && state.paying) renderPay();
    else if (state.stage === 'done' && state.placed) renderDone();
    else renderShop();

    // Messages show in the pop-up once, then are cleared
    if (state.payError) sw.alert({ tone: 'danger', title: 'Your order is not saved yet', text: state.payError });
    else if (state.error) sw.alert({ tone: 'warning', title: 'Please check your order', text: state.error });
    state.payError = '';
    state.error = '';
    saveState();
  }

  // ---------- Actions ----------
  function startResetTimer() {
    clearTimeout(resetTimer);
    resetTimer = setTimeout(finish, (sw.config.resetAfterMinutes || 10) * 60000);
  }

  // Cart → pay screen: re-check stock first, save nothing
  async function goToPay() {
    if (!canPay()) return;
    const before = JSON.stringify(cartLines());
    state.working = true;
    state.error = '';
    render();
    try {
      await loadPantry();
    } catch (e) {
      state.working = false;
      state.error = 'We could not reach the pantry. Please check the internet and try again.';
      render();
      return;
    }
    if (JSON.stringify(cartLines()) !== before) {
      state.working = false;
      state.error = 'Some items just ran out, so your order was updated. Please check it before paying.';
      render();
      return;
    }

    // Hold an order code for this guest so it can go in the payment note (kept after "Back to my order")
    if (!state.heldRef) {
      const held = await sw.db.rpc('reserve_order_ref');
      if (held.error || !held.data) {
        state.working = false;
        state.error = 'We could not reach the pantry. Please check the internet and try again.';
        render();
        return;
      }
      state.heldRef = held.data;
    }
    state.working = false;

    state.paying = {
      ref: state.heldRef,
      name: state.guestName.trim(),
      total: cartTotal(),
      lines: cartLines().map(function (l) {
        const i = itemById(l[0]);
        return { id: i.id, name: i.name, price: i.price, qty: l[1] };
      })
    };
    state.payError = '';
    state.showCart = false;
    state.stage = 'pay';
    render();
    window.scrollTo(0, 0);
    startResetTimer();
  }

  // "I've paid" → save the order (stock is taken off now)
  async function confirmPaid() {
    const p = state.paying;
    if (!p || state.working) return;
    state.working = true;
    state.payError = '';
    render();

    const res = await sw.db.rpc('place_order', {
      p_guest_name: p.name,
      p_items: p.lines.map(function (l) { return { item_id: l.id, qty: l.qty }; }),
      p_ref: p.ref,
      p_location_key: kioskKey || null
    });
    state.working = false;

    if (res.error || !res.data || !res.data.length) {
      // P0001 = a message written for guests in place_order (sold out, empty order, missing name)
      const why = res.error && res.error.code === 'P0001' ? res.error.message + ' ' : 'We could not save your order. ';
      state.payError = why + 'If you already paid, please message us in Airbnb chat and we will sort it out.';
      render();
      return;
    }

    state.placed = {
      ref: res.data[0].order_ref,
      shownRef: p.ref,
      total: Number(res.data[0].order_total),
      shown: p.total,
      name: p.name
    };
    state.heldRef = '';
    state.cart = {};
    state.paying = null;
    state.stage = 'done';
    render();
    window.scrollTo(0, 0);
    startResetTimer();
    loadPantry().catch(function () { /* refreshed again on Done */ });
  }

  // Pay screen → back to the cart, keeping the order and name (nothing was saved)
  function backToOrder() {
    clearTimeout(resetTimer);
    state.paying = null;
    state.payError = '';
    state.stage = 'shop';
    render();
    window.scrollTo(0, 0);
  }

  // Start over for the next guest (also runs on its own after the reset time)
  function finish() {
    clearTimeout(resetTimer);
    state.cart = {};
    state.paying = null;
    state.placed = null;
    state.heldRef = '';
    state.stage = 'shop';
    state.guestName = '';
    state.error = '';
    state.payError = '';
    state.working = false;
    state.showCart = false;
    state.cat = 'all';
    state.search = '';
    render();
    window.scrollTo(0, 0);
    loadPantry().then(render).catch(function () { /* keep the list we have */ });
  }

  app.addEventListener('click', function (e) {
    const el = e.target.closest('[data-cat], [data-add], [data-dec], [data-qr], [data-action], #toPay');
    if (!el || el.disabled) return;

    if (el.dataset.cat) {
      state.cat = el.dataset.cat;
      state.search = '';
      render();
    } else if (el.dataset.add) {
      const id = Number(el.dataset.add);
      const item = itemById(id);
      if (item && (state.cart[id] || 0) < item.stock) {
        state.cart[id] = (state.cart[id] || 0) + 1;
        state.error = '';
        render();
      }
    } else if (el.dataset.dec) {
      const id = Number(el.dataset.dec);
      state.cart[id] = Math.max(0, (state.cart[id] || 0) - 1);
      render();
    } else if (el.dataset.qr) {
      // Show one payment QR big, so it is easy to scan
      const q = (sw.config.paymentQrs || [])[Number(el.dataset.qr)];
      if (q) {
        sw.alert({
          title: 'Pay with ' + q.label,
          text: state.paying ? 'Pay exactly ' + sw.peso(state.paying.total) + ' and put ' + state.paying.ref + ' in the payment note.' : '',
          image: { src: q.src, alt: q.label + ' payment QR code' },
          ok: 'Close'
        });
      }
    } else if (el.id === 'toPay') {
      goToPay();
    } else {
      switch (el.dataset.action) {
        case 'open-cart': state.showCart = true; render(); break;
        case 'close-cart': state.showCart = false; render(); break;
        case 'clear': state.cart = {}; state.error = ''; render(); break;
        case 'clear-search': state.search = ''; render(); break;
        case 'paid': confirmPaid(); break;
        case 'back': if (!state.working) backToOrder(); break;
        case 'finish': finish(); break;
        case 'retry': start(); break;
      }
    }
  });

  // ---------- Start ----------
  async function start() {
    if (!sw.ready) { renderState('setup'); return; }
    restoreState();
    renderState('loading');
    try {
      // Find this kiosk's unit first; a wrong or old link shows a message instead of the pantry
      const unit = await sw.db.rpc('kiosk_location', { p_key: kioskKey || null });
      if (unit.error) throw unit.error;
      if (!unit.data || !unit.data.length) { renderState('badlink'); return; }
      state.unit = { id: unit.data[0].location_id, name: unit.data[0].location_name };
      const label = document.getElementById('unitName');
      if (label) label.textContent = ' · ' + state.unit.name;
      await loadPantry();
      render();
      // Back on the pay or thank-you screen after a refresh: the auto-reset keeps running
      if (state.stage !== 'shop') startResetTimer();
    } catch (e) {
      renderState('error');
    }
  }

  start();
})();
