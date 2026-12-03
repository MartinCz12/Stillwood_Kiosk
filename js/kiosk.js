// Stillwood Mini Pantry – guest kiosk.
// Guests pick items and place the order (stock is taken off right away),
// then pay by QR and send proof in Airbnb chat. The owner marks it paid later.
(function () {
  const sw = window.sw;
  const app = document.getElementById('app');

  const state = {
    categories: [],
    items: [],
    cart: {},          // item id -> qty
    cat: 'all',        // 'all' or a category id as text
    guestName: '',
    stage: 'shop',     // 'shop' | 'pay'
    showCart: false,   // phone layout: order panel open
    placing: false,
    error: '',
    placed: null       // { ref, total, name, lines: [{ name, price, qty }] }
  };
  let resetTimer = null;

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
      sw.db.from('items')
        .select('id, category_id, name, unit_label, price, stock, icon, sort_order')
        .eq('is_active', true)
        .order('sort_order')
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

  function canPlaceOrder() {
    return cartLines().length > 0 && state.guestName.trim().length > 0 && !state.placing;
  }

  function renderShop() {
    const lines = cartLines();
    const total = cartTotal();
    const count = cartCount();
    const shown = state.categories.filter(function (c) { return state.cat === 'all' || String(c.id) === state.cat; });
    app.innerHTML = `
      <div class="kiosk">
        <div class="shelf">
          <nav class="chips" aria-label="Categories">
            <button class="chip ${state.cat === 'all' ? 'on' : ''}" data-cat="all"><i class="fa-solid fa-border-all"></i>All</button>
            ${state.categories.map(function (c) {
              return `<button class="chip ${state.cat === String(c.id) ? 'on' : ''}" data-cat="${c.id}"><i class="fa-solid ${sw.esc(c.icon)}"></i>${sw.esc(shortName(c.name))}</button>`;
            }).join('')}
          </nav>
          ${shown.map(renderSection).join('')}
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
          ${state.error ? `<wa-callout variant="danger" appearance="filled-outlined" size="small"><i slot="icon" class="fa-solid fa-circle-exclamation"></i>${sw.esc(state.error)}</wa-callout>` : ''}
          <wa-button class="sw-primary" id="placeOrder" ${canPlaceOrder() ? '' : 'disabled'} ${state.placing ? 'loading' : ''}>
            <i slot="start" class="fa-solid fa-qrcode"></i>Place order · ${sw.peso(total)}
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
      document.getElementById('placeOrder').disabled = !canPlaceOrder();
    });
  }

  function renderPay() {
    const p = state.placed;
    const qrs = (sw.config.paymentQrs || []).map(function (q) {
      return `<figure class="qr"><img src="${sw.esc(q.src)}" alt="${sw.esc(q.label)}"><figcaption>${sw.esc(q.label)}</figcaption></figure>`;
    }).join('');

    app.innerHTML = `
      <div class="pay">
        <section class="panel">
          <h2>Thank you, ${sw.esc(p.name)}!</h2>
          <p class="lead">Please pay <b>${sw.peso(p.total)}</b> now.</p>
          <ol class="how">
            <li>Scan one of the payment QR codes below.</li>
            <li>Pay exactly <b>${sw.peso(p.total)}</b>.</li>
            <li>Send your payment screenshot through Airbnb chat with your order code <b>${sw.esc(p.ref)}</b>.</li>
          </ol>
          <div class="qrs">${qrs}</div>
          <wa-button class="sw-primary" data-action="finish"><i slot="start" class="fa-solid fa-check"></i>Done, back to pantry</wa-button>
        </section>
        <section class="panel">
          <h2 class="sum-head">Order summary <span class="ref">${sw.esc(p.ref)}</span></h2>
          <div class="sum">
            ${p.lines.map(function (l) { return `<div><span>${l.qty}× ${sw.esc(l.name)}</span><span>${sw.peso(l.price * l.qty)}</span></div>`; }).join('')}
          </div>
          <div class="total"><span>Total</span><span>${sw.peso(p.total)}</span></div>
        </section>
      </div>`;
  }

  function render() {
    if (state.stage === 'pay' && state.placed) renderPay();
    else renderShop();
  }

  // ---------- Actions ----------
  async function placeOrder() {
    const lines = cartLines();
    const name = state.guestName.trim();
    if (!lines.length || !name || state.placing) return;

    state.placing = true;
    state.error = '';
    render();

    const res = await sw.db.rpc('place_order', {
      p_guest_name: name,
      p_items: lines.map(function (l) { return { item_id: l[0], qty: l[1] }; })
    });
    state.placing = false;

    if (res.error || !res.data || !res.data.length) {
      // P0001 = a message written for guests in place_order (sold out, empty order, missing name)
      state.error = res.error && res.error.code === 'P0001'
        ? res.error.message
        : 'We could not place the order. Please check the internet and try again.';
      try { await loadPantry(); } catch (e) { /* keep the list we have */ }
      render();
      return;
    }

    state.placed = {
      ref: res.data[0].order_ref,
      total: Number(res.data[0].order_total),
      name: name,
      lines: lines.map(function (l) { const i = itemById(l[0]); return { name: i.name, price: i.price, qty: l[1] }; })
    };
    state.cart = {};
    state.showCart = false;
    state.stage = 'pay';
    render();
    window.scrollTo(0, 0);

    clearTimeout(resetTimer);
    resetTimer = setTimeout(finish, (sw.config.resetAfterMinutes || 10) * 60000);
    loadPantry().catch(function () { /* refreshed again on Done */ });
  }

  function finish() {
    clearTimeout(resetTimer);
    state.placed = null;
    state.stage = 'shop';
    state.guestName = '';
    state.error = '';
    state.cat = 'all';
    render();
    window.scrollTo(0, 0);
    loadPantry().then(render).catch(function () { /* keep the list we have */ });
  }

  app.addEventListener('click', function (e) {
    const el = e.target.closest('[data-cat], [data-add], [data-dec], [data-action], #placeOrder');
    if (!el || el.disabled) return;

    if (el.dataset.cat) {
      state.cat = el.dataset.cat;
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
    } else if (el.id === 'placeOrder') {
      placeOrder();
    } else {
      switch (el.dataset.action) {
        case 'open-cart': state.showCart = true; render(); break;
        case 'close-cart': state.showCart = false; render(); break;
        case 'clear': state.cart = {}; state.error = ''; render(); break;
        case 'finish': finish(); break;
        case 'retry': start(); break;
      }
    }
  });

  // ---------- Start ----------
  async function start() {
    if (!sw.ready) { renderState('setup'); return; }
    renderState('loading');
    try {
      await loadPantry();
      render();
    } catch (e) {
      renderState('error');
    }
  }

  start();
})();
