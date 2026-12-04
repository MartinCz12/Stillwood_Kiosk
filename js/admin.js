// Stillwood Mini Pantry – owner screen.
// Hidden page, Supabase email + password login, owner account only (is_admin()).
// Three sections from the header tabs:
//   Stock         – count the shelf with − / + (saved together), fill to target, add / edit items,
//                   and manage categories (add, rename, icon, order, delete) from the Categories button
//   Orders        – check each "I've paid" order against the Airbnb chat screenshot, then Mark paid or Cancel
//   Shopping list – what to buy to fill the shelf, copyable as text
(function () {
  const sw = window.sw;
  const app = document.getElementById('app');
  const nav = document.getElementById('adminNav');
  const signOutBtn = document.getElementById('signOut');
  const unitWrap = document.getElementById('unitWrap');
  const unitPick = document.getElementById('unitPick');
  const unitsBtn = document.getElementById('unitsBtn');
  const UNIT_KEY = 'stillwood-admin-unit';   // the unit picked last time on this device
  let unitPickHtml = '';                     // the picker's options last drawn (redrawn only when they change)

  // Add / edit item form (one dialog, filled in each time it opens)
  const dialog = document.createElement('dialog');
  dialog.className = 'item-dialog';
  document.body.appendChild(dialog);
  let editing = null;      // item being edited, or null when adding a new one
  let dialogBusy = false;

  // Font Awesome icons the owner can pick for an item: [class, label]
  const ICONS = [
    ['fa-mug-hot', 'Hot drink'],
    ['fa-mug-saucer', 'Coffee'],
    ['fa-cubes-stacked', 'Sugar / creamer'],
    ['fa-bowl-food', 'Noodles'],
    ['fa-bowl-rice', 'Cup noodles'],
    ['fa-pepper-hot', 'Spicy'],
    ['fa-cookie-bite', 'Chips'],
    ['fa-seedling', 'Nuts'],
    ['fa-bottle-water', 'Water'],
    ['fa-glass-water', 'Can / glass'],
    ['fa-prescription-bottle', 'Small bottle'],
    ['fa-candy-cane', 'Sweets'],
    ['fa-cookie', 'Cookies'],
    ['fa-box', 'Other']
  ];

  const state = {
    view: 'stock',       // 'stock' | 'orders' | 'shopping'
    loc: null,           // id of the unit picked in the header (Stock and Shopping list show this unit)
    locations: [],       // all units (condos), with their secret kiosk key
    allItems: [],        // every item, shared and unit-only
    links: [],           // stock, target and shown/hidden for each unit + item
    items: [],           // the picked unit's items, with that unit's stock, par_level and is_active
    orders: [],
    categories: [],
    itemFilter: 'all',   // 'all' | 'low' | 'soldout' | 'hidden'
    itemSearch: '',      // item name search on the Stock tab
    closed: {},          // category id -> true when its card is folded
    counts: {},          // item id -> new shelf count, not saved yet
    orderFilter: 'all',  // 'all' | 'pending' | 'paid' | 'cancelled'
    orderUnit: 0,        // Orders tab: 0 = all units, otherwise one unit's id
    search: '',          // order search text (code or guest name)
    selected: '',        // order code shown in the detail panel
    busy: '',            // key of the action running right now
    error: '',
    notice: ''
  };
  let refreshTimer = null;

  const ITEM_FILTERS = { all: 'All', low: 'Low', soldout: 'Sold out', hidden: 'Hidden' };
  const ORDER_FILTERS = { all: 'All', pending: 'Waiting', paid: 'Paid', cancelled: 'Cancelled' };
  const isLow = function (i) { return i.stock <= Math.ceil(i.par_level * 0.3); };
  const sumTotals = function (list) { return list.reduce(function (s, o) { return s + o.total; }, 0); };
  const plural = function (n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); };
  const has = function (obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); };
  const when = function (iso) {
    return new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };
  const callout = function (variant, text) {
    const icon = variant === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation';
    return `<wa-callout variant="${variant}" appearance="filled-outlined" size="small"><i slot="icon" class="fa-solid ${icon}"></i>${sw.esc(text)}</wa-callout>`;
  };
  const itemById = function (id) { return state.items.find(function (i) { return i.id === id; }); };
  const categoryIcon = function (id) {
    const c = state.categories.find(function (x) { return x.id === Number(id); });
    return c && c.icon ? c.icon : 'fa-box';
  };
  const itemIcon = function (i) { return i.icon || categoryIcon(i.category_id); };
  const countOf = function (id) {
    const item = itemById(id);
    return has(state.counts, id) ? state.counts[id] : (item ? item.stock : 0);
  };
  const unitById = function (id) { return state.locations.find(function (l) { return l.id === id; }); };
  const unitName = function (id) { const l = unitById(id); return l ? l.name : 'Unknown unit'; };
  const kioskLink = function (l) { return window.location.origin + '/?u=' + encodeURIComponent(l.kiosk_key); };

  // The picked unit's items: shared ones plus its own, with this unit's stock, target and shown/hidden
  function buildItems() {
    if (!unitById(state.loc)) {
      let saved = 0;
      try { saved = Number(localStorage.getItem(UNIT_KEY)); } catch (e) { /* no storage: use the plain-link unit */ }
      const pick = unitById(saved) || state.locations.find(function (l) { return l.is_default; }) || state.locations[0];
      state.loc = pick ? pick.id : null;
    }
    const mine = {};
    state.links.forEach(function (li) { if (li.location_id === state.loc) mine[li.item_id] = li; });
    state.items = state.allItems
      .filter(function (i) { return (i.location_id === null || i.location_id === state.loc) && mine[i.id]; })
      .map(function (i) {
        const li = mine[i.id];
        return Object.assign({}, i, { stock: li.stock, par_level: li.par_level, is_active: li.is_active });
      });
    // Redrawing the options closes an open list, so an auto refresh only redraws when something changed
    const options = state.locations.map(function (l) {
      return `<option value="${l.id}" ${l.id === state.loc ? 'selected' : ''}>${sw.esc(l.name)}${l.is_active ? '' : ' (off)'}</option>`;
    }).join('');
    if (options !== unitPickHtml) {
      unitPick.innerHTML = options;
      unitPickHtml = options;
    }
  }

  function setUnit(id) {
    state.loc = id;
    state.counts = {};
    state.closed = {};
    try { localStorage.setItem(UNIT_KEY, String(id)); } catch (e) { /* not remembered on this device */ }
    buildItems();
    render();
  }

  // ---------- Sign in ----------
  function renderLogin(message) {
    signOutBtn.hidden = true;
    nav.hidden = true;
    unitWrap.hidden = true;
    unitsBtn.hidden = true;
    app.innerHTML = `
      <form class="login panel" id="loginForm">
        <h2>Owner sign in</h2>
        <wa-input id="email" type="email" label="Email" autocomplete="username" required></wa-input>
        <wa-input id="password" type="password" label="Password" autocomplete="current-password" password-toggle required></wa-input>
        <wa-button class="sw-primary" type="submit" id="loginBtn"><i slot="start" class="fa-solid fa-right-to-bracket"></i>Sign in</wa-button>
      </form>`;
    document.getElementById('loginForm').addEventListener('submit', signIn);
    if (message) sw.alert({ tone: 'danger', title: 'Could not sign in', text: message });
  }

  async function signIn(e) {
    e.preventDefault();
    const btn = document.getElementById('loginBtn');
    btn.loading = true;
    const email = (document.getElementById('email').value || '').trim();
    const password = document.getElementById('password').value || '';
    const res = await sw.db.auth.signInWithPassword({ email: email, password: password });
    if (res.error) {
      renderLogin('Email or password is not correct.');
      return;
    }
    await enter();
  }

  async function enter() {
    const admin = await sw.db.rpc('is_admin');
    if (admin.error || admin.data !== true) {
      await sw.db.auth.signOut();
      renderLogin('This account is not allowed to manage the pantry.');
      return;
    }
    signOutBtn.hidden = false;
    nav.hidden = false;
    unitWrap.hidden = false;
    unitsBtn.hidden = false;
    app.innerHTML = '<div class="state"><wa-spinner></wa-spinner><p>Loading…</p></div>';
    await refresh();

    // Keep orders fresh, but never while the owner is typing or has unsaved counts
    clearInterval(refreshTimer);
    refreshTimer = setInterval(function () {
      const typing = document.activeElement && document.activeElement.matches('input, #app select');
      const unsaved = Object.keys(state.counts).length > 0;
      if (!state.busy && !typing && !unsaved && !dialog.open && !catDialog.open && !unitDialog.open) refresh();
    }, 60000);
  }

  signOutBtn.addEventListener('click', async function () {
    clearInterval(refreshTimer);
    if (dialog.open) dialog.close();
    if (catDialog.open) catDialog.close();
    if (unitDialog.open) unitDialog.close();
    state.counts = {};
    await sw.db.auth.signOut();
    renderLogin('');
  });

  // ---------- Data ----------
  async function refresh() {
    const r = await Promise.all([
      sw.db.from('items')
        .select('id, category_id, location_id, name, unit_label, price, icon, price_verified, sort_order, categories(name, sort_order)')
        .order('category_id')
        .order('sort_order'),
      sw.db.from('orders')
        .select('id, ref, location_id, guest_name, total, status, created_at, paid_at, cancelled_at, order_items(item_name, qty, unit_price)')
        .order('created_at', { ascending: false })
        .limit(300),
      sw.db.from('categories')
        .select('id, name, icon, sort_order')
        .order('sort_order'),
      sw.db.from('locations')
        .select('id, name, kiosk_key, is_default, is_active, sort_order')
        .order('sort_order')
        .order('id'),
      sw.db.from('location_items')
        .select('location_id, item_id, stock, par_level, is_active')
    ]);
    if (r.some(function (x) { return x.error; })) {
      state.error = 'Could not load the latest data. Check the internet and try again.';
      render();
      return;
    }
    state.error = '';
    state.allItems = r[0].data.map(function (i) { return Object.assign({}, i, { price: Number(i.price) }); });
    state.orders = r[1].data.map(function (o) { return Object.assign({}, o, { total: Number(o.total) }); });
    state.categories = r[2].data;
    state.locations = r[3].data;
    state.links = r[4].data;
    buildItems();

    // Forget unsaved counts for items that are gone or already at that number
    Object.keys(state.counts).forEach(function (key) {
      const item = itemById(Number(key));
      if (!item || item.stock === state.counts[key]) delete state.counts[key];
    });
    render();
  }

  // ---------- Header tabs ----------
  function updateNav() {
    const pending = state.orders.filter(function (o) { return o.status === 'pending'; }).length;
    const toBuy = shoppingList().length;
    nav.querySelectorAll('[data-view]').forEach(function (b) {
      const on = b.dataset.view === state.view;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const ordersBadge = document.getElementById('navOrders');
    ordersBadge.textContent = pending;
    ordersBadge.hidden = !pending;
    const shopBadge = document.getElementById('navShop');
    shopBadge.textContent = toBuy;
    shopBadge.hidden = !toBuy;
  }

  function showView(view) {
    state.view = view;
    state.error = '';
    state.notice = '';
    render();
    window.scrollTo(0, 0);
  }

  nav.addEventListener('click', function (e) {
    const el = e.target.closest('[data-view]');
    if (el) showView(el.dataset.view);
  });

  function render() {
    updateNav();
    const body = state.view === 'orders' ? renderOrdersView()
      : state.view === 'shopping' ? renderShoppingView()
        : renderStockView();
    app.innerHTML = `<div class="owner">${body}</div>`;
    if (state.view === 'stock') updateSaveBar();

    // Messages show in the pop-up once, then are cleared
    if (state.error) sw.alert({ tone: 'danger', title: 'Something went wrong', text: state.error });
    else if (state.notice) sw.alert({ tone: 'success', title: 'Done', text: state.notice });
    state.error = '';
    state.notice = '';
  }

  // ---------- Stock tab ----------
  function renderStockView() {
    const weekAgo = Date.now() - 7 * 86400000;
    const here = state.orders.filter(function (o) { return o.location_id === state.loc; });
    const paidWeek = here.filter(function (o) { return o.status === 'paid' && o.paid_at && new Date(o.paid_at).getTime() >= weekAgo; });
    const pending = here.filter(function (o) { return o.status === 'pending'; });
    const allPending = state.orders.filter(function (o) { return o.status === 'pending'; });
    const active = state.items.filter(function (i) { return i.is_active; });
    const low = active.filter(isLow);
    const shelf = active.reduce(function (s, i) { return s + i.stock * i.price; }, 0);
    const chipCounts = {
      all: active.length,
      low: active.filter(function (i) { return i.stock > 0 && isLow(i); }).length,
      soldout: active.filter(function (i) { return i.stock === 0; }).length,
      hidden: state.items.length - active.length
    };

    return `
      ${allPending.length ? `<button class="attention" data-view="orders">
        <i class="fa-solid fa-circle-exclamation"></i>
        <span><b>${plural(allPending.length, 'order')} to check</b> · guests say they paid ${sw.peso(sumTotals(allPending))}. Match the screenshots in Airbnb chat.</span>
        <span class="attention-go">Review orders <i class="fa-solid fa-arrow-right"></i></span>
      </button>` : ''}
      <div class="view-head">
        <div>
          <h1>Stock</h1>
          <p class="mut">${sw.esc(unitName(state.loc))} · count the shelf, refill, and edit what guests can buy.</p>
        </div>
        <dl class="stats">
          <div><dt>Paid · last 7 days</dt><dd>${sw.peso(sumTotals(paidWeek))}</dd></div>
          <div class="${pending.length ? 'alert' : ''}"><dt>Waiting to confirm</dt><dd>${pending.length} · ${sw.peso(sumTotals(pending))}</dd></div>
          <div class="${low.length ? 'alert' : ''}"><dt>Low or sold out</dt><dd>${low.length} <small>of ${active.length}</small></dd></div>
          <div><dt>Shelf value</dt><dd>${sw.peso(shelf)}</dd></div>
        </dl>
      </div>
      <div class="toolbar">
        <label class="search">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input type="search" id="itemSearch" placeholder="Find an item" value="${sw.esc(state.itemSearch)}" autocomplete="off" aria-label="Find an item">
        </label>
        <div class="chips">${Object.keys(ITEM_FILTERS).map(function (f) {
          return `<button class="chip ${state.itemFilter === f ? 'on' : ''}" data-ifilter="${f}">${ITEM_FILTERS[f]} <span>${chipCounts[f]}</span></button>`;
        }).join('')}</div>
        <span class="spacer"></span>
        <wa-button class="sw-ghost" data-cats="open"><i slot="start" class="fa-solid fa-layer-group"></i>Categories</wa-button>
        <wa-button class="sw-primary" data-edit="new"><i slot="start" class="fa-solid fa-plus"></i>Add item</wa-button>
      </div>
      <div class="stock-list" id="stockList">${renderStockList()}</div>
      <div class="save-bar" id="saveBar" hidden></div>`;
  }

  function stockMatches(i) {
    const f = state.itemFilter;
    if (f === 'hidden' ? i.is_active : !i.is_active) return false;
    if (f === 'low' && !(i.stock > 0 && isLow(i))) return false;
    if (f === 'soldout' && i.stock !== 0) return false;
    const q = state.itemSearch.trim().toLowerCase();
    return !q || i.name.toLowerCase().includes(q);
  }

  // One card per category, in kiosk order. A filter or search opens every card.
  function renderStockList() {
    const narrowed = state.itemFilter !== 'all' || state.itemSearch.trim() !== '';
    const html = state.categories.map(function (c) {
      const items = state.items
        .filter(function (i) { return i.category_id === c.id && stockMatches(i); })
        .sort(function (a, b) { return a.sort_order - b.sort_order; });
      if (!items.length) return '';
      const need = items.filter(function (i) { return i.is_active && isLow(i); }).length;
      const open = narrowed || !state.closed[c.id];
      const meta = state.itemFilter === 'hidden' ? ''
        : need ? `<span class="group-meta warn">${need} need restock</span>`
          : '<span class="group-meta good">All stocked</span>';
      return `<section class="group">
        <button class="group-head" data-group="${c.id}" aria-expanded="${open}" ${narrowed ? 'disabled' : ''}>
          <i class="fa-solid fa-chevron-down group-turn"></i>
          <h2>${sw.esc(c.name)}</h2>
          <span class="mut">${plural(items.length, 'item')}</span>
          ${meta}
        </button>
        ${open ? `<div class="srow s-head" aria-hidden="true"><span></span><span>Item</span><span>Price</span><span>On shelf</span><span>Status</span><span>Count now</span><span></span></div>
        ${items.map(renderStockRow).join('')}` : ''}
      </section>`;
    }).join('');
    return html || '<p class="empty">No items match.</p>';
  }

  function renderStockRow(i) {
    const edited = has(state.counts, i.id);
    const count = edited ? state.counts[i.id] : i.stock;
    const pct = Math.min(100, Math.round(i.stock / i.par_level * 100));
    const name = sw.esc(i.name);
    const flag = !i.is_active ? '<span class="flag">Hidden</span>'
      : i.stock === 0 ? '<span class="flag out">Sold out</span>'
        : isLow(i) ? '<span class="flag low">Low</span>'
          : '<span class="flag ok">In stock</span>';
    return `<div class="srow${edited ? ' edited' : ''}${isLow(i) ? ' low' : ''}" id="row-${i.id}">
      <span class="s-ico"><i class="fa-solid ${sw.esc(itemIcon(i))}"></i></span>
      <div class="s-name">
        <b>${name}</b>
        <span class="mut">${sw.esc(i.unit_label)}<span class="s-unit-price"> · ${sw.peso(i.price)}</span>${i.price_verified ? '' : ' · <em>price to confirm</em>'}</span>
      </div>
      <span class="s-price">${sw.peso(i.price)}</span>
      <div class="s-level"><span class="meter"><i style="width:${pct}%"></i></span><span class="s-of">${i.stock} / ${i.par_level}</span></div>
      <span class="s-flag">${flag}</span>
      <div class="stepper">
        <button data-step="-1" data-id="${i.id}" aria-label="One less ${name}"><i class="fa-solid fa-minus"></i></button>
        <input type="number" min="0" step="1" inputmode="numeric" id="count-${i.id}" data-count="${i.id}" value="${count}" aria-label="Count now for ${name}">
        <button data-step="1" data-id="${i.id}" aria-label="One more ${name}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <div class="s-acts">
        <button class="mini-btn" data-fill="${i.id}" title="Set the count to the target stock">Fill to ${i.par_level}</button>
        <button class="icon-btn" data-edit="${i.id}" aria-label="Edit ${name}"><i class="fa-solid fa-pen"></i></button>
      </div>
    </div>`;
  }

  // Change a count on screen only (saved later with "Save N counts")
  function setCount(id, value) {
    const item = itemById(id);
    if (!item) return;
    if (value === item.stock) delete state.counts[id];
    else state.counts[id] = value;
    const input = document.getElementById('count-' + id);
    if (input && Number(input.value) !== value) input.value = value;
    const row = document.getElementById('row-' + id);
    if (row) row.classList.toggle('edited', has(state.counts, id));
    updateSaveBar();
  }

  function updateSaveBar() {
    const bar = document.getElementById('saveBar');
    if (!bar) return;
    const ids = Object.keys(state.counts).map(Number).filter(function (id) { return itemById(id); });
    bar.hidden = ids.length === 0;
    if (!ids.length) { bar.innerHTML = ''; return; }
    const names = ids.slice(0, 3).map(function (id) {
      const i = itemById(id);
      return sw.esc(i.name) + ' ' + i.stock + ' → ' + state.counts[id];
    });
    const more = ids.length > 3 ? ' and ' + (ids.length - 3) + ' more' : '';
    const saving = state.busy === 'counts';
    bar.innerHTML = `
      <span><b>${plural(ids.length, 'count')} changed</b> <span class="save-list">· ${names.join(', ')}${more}</span></span>
      <span class="spacer"></span>
      <button class="bar-btn ghost" data-counts="undo" ${saving ? 'disabled' : ''}>Undo</button>
      <button class="bar-btn" data-counts="save" ${saving ? 'disabled' : ''}><i class="fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-check'}"></i>${saving ? 'Saving…' : 'Save ' + plural(ids.length, 'count')}</button>`;
  }

  // Save every changed count, one set_stock call each
  async function saveCounts() {
    const ids = Object.keys(state.counts).map(Number);
    if (!ids.length) return;
    state.busy = 'counts';
    state.error = '';
    state.notice = '';
    updateSaveBar();
    const failed = [];
    for (const id of ids) {
      const item = itemById(id);
      const res = await sw.db.rpc('set_stock', { p_item_id: id, p_new_stock: state.counts[id], p_note: 'Stock count', p_location_id: state.loc });
      if (res.error) failed.push(item ? item.name : 'item ' + id);
      else delete state.counts[id];
    }
    state.busy = '';
    if (failed.length) {
      state.error = 'Could not save ' + failed.join(', ') + '. Check the internet and press Save again.';
    } else {
      state.notice = plural(ids.length, 'count') + ' saved.';
    }
    await refresh();
  }

  // ---------- Orders tab ----------
  // Orders of the unit chosen on the Orders tab (all units when none is chosen)
  function unitOrders() {
    if (!state.orderUnit || !unitById(state.orderUnit)) return state.orders;
    return state.orders.filter(function (o) { return o.location_id === state.orderUnit; });
  }

  function selectedOrder() {
    const list = unitOrders();
    return list.find(function (o) { return o.ref === state.selected; })
      || list.find(function (o) { return o.status === 'pending'; })
      || list[0]
      || null;
  }

  function statusFlag(o) {
    if (o.status === 'paid') return '<span class="flag ok"><i class="fa-solid fa-check"></i>Paid</span>';
    if (o.status === 'cancelled') return '<span class="flag">Cancelled</span>';
    return '<span class="flag low">Guest says paid</span>';
  }

  function renderOrdersView() {
    const waiting = unitOrders().filter(function (o) { return o.status === 'pending'; }).length;
    // The unit filter only shows when there is more than one unit
    const unitFilter = state.locations.length > 1 ? `<label class="unit-pick order-unit">
            <i class="fa-solid fa-building"></i>
            <select id="orderUnit" aria-label="Show orders from">
              <option value="0" ${state.orderUnit ? '' : 'selected'}>All units</option>
              ${state.locations.map(function (l) {
                return `<option value="${l.id}" ${l.id === state.orderUnit ? 'selected' : ''}>${sw.esc(l.name)}</option>`;
              }).join('')}
            </select>
          </label>` : '';
    return `
      <div class="view-head">
        <div>
          <h1>Orders</h1>
          <p class="mut">Confirm each order after you see the guest's payment screenshot in Airbnb chat.</p>
        </div>
        <div class="order-tools">
          ${unitFilter}
          <label class="search">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="search" id="orderSearch" placeholder="Order code or guest name" value="${sw.esc(state.search)}" autocomplete="off" aria-label="Find an order code or guest name">
          </label>
          <div class="seg${state.search.trim() ? ' muted' : ''}" role="group" aria-label="Show">${Object.keys(ORDER_FILTERS).map(function (f) {
            return `<button class="${state.orderFilter === f ? 'on' : ''}" data-ofilter="${f}">${ORDER_FILTERS[f]}${f === 'pending' && waiting ? ' ' + waiting : ''}</button>`;
          }).join('')}</div>
        </div>
      </div>
      <div class="orders-cols">
        <section class="order-list" id="orderList">${renderOrderList()}</section>
        <section class="order-detail panel" id="orderDetail">${renderOrderDetail()}</section>
      </div>`;
  }

  // A search looks through all loaded orders of the chosen unit; otherwise the chosen filter
  function renderOrderList() {
    const shown = unitOrders();
    const q = state.search.trim().toLowerCase();
    if (q) {
      const found = shown.filter(function (o) { return o.ref.toLowerCase().includes(q) || o.guest_name.toLowerCase().includes(q); });
      return found.length
        ? found.map(renderOrderRow).join('')
        : `<p class="empty">No order matches "${sw.esc(state.search.trim())}" in the latest ${shown.length} orders.</p>`;
    }
    if (state.orderFilter === 'all') {
      if (!shown.length) return '<p class="empty">No orders yet.</p>';
      const waiting = shown.filter(function (o) { return o.status === 'pending'; });
      const done = shown.filter(function (o) { return o.status !== 'pending'; });
      return (waiting.length
        ? `<h2 class="list-head warn">Needs checking · ${waiting.length}</h2>${waiting.map(renderOrderRow).join('')}`
        : '<p class="list-clear"><i class="fa-solid fa-circle-check"></i>Nothing to check right now.</p>')
        + (done.length ? `<h2 class="list-head">Done</h2>${done.map(renderOrderRow).join('')}` : '');
    }
    const list = unitOrders().filter(function (o) { return o.status === state.orderFilter; });
    return list.length ? list.map(renderOrderRow).join('') : '<p class="empty">No orders here.</p>';
  }

  function renderOrderRow(o) {
    const sel = selectedOrder();
    const on = sel && sel.ref === o.ref;
    const sub = o.status === 'paid' && o.paid_at ? 'Paid ' + when(o.paid_at)
      : o.status === 'cancelled' && o.cancelled_at ? 'Cancelled ' + when(o.cancelled_at)
        : when(o.created_at);
    return `<button class="orow ${o.status}${on ? ' on' : ''}" data-order="${sw.esc(o.ref)}" ${on ? 'aria-current="true"' : ''}>
      <b class="orow-ref">${sw.esc(o.ref)}</b>
      <b class="orow-total">${sw.peso(o.total)}</b>
      <span class="mut">${sw.esc(o.guest_name)} · ${sw.esc(unitName(o.location_id))} · ${sub}</span>
      ${statusFlag(o)}
    </button>`;
  }

  function renderOrderDetail() {
    const o = selectedOrder();
    if (!o) return '<p class="empty">Orders from the kiosk show up here.</p>';
    const ref = sw.esc(o.ref);
    const guest = sw.esc(o.guest_name);
    const lines = o.order_items || [];
    const pieces = lines.reduce(function (s, l) { return s + l.qty; }, 0);
    const sub = o.status === 'pending' ? 'tapped “I\'ve paid” ' + when(o.created_at)
      : o.status === 'paid' ? 'paid ' + when(o.paid_at || o.created_at)
        : 'cancelled' + (o.cancelled_at ? ' ' + when(o.cancelled_at) : '');
    return `
      <div class="od-head">
        <div>
          ${statusFlag(o)}
          <h2 class="od-ref">${ref}</h2>
          <p class="mut">${guest} · ${sw.esc(unitName(o.location_id))} · ${sub}</p>
        </div>
        <div class="od-total"><span class="mut">${o.status === 'pending' ? 'To receive' : 'Total'}</span><b>${sw.peso(o.total)}</b></div>
      </div>
      <div class="od-lines">${lines.map(function (l) {
        return `<div><span class="mut">${l.qty}×</span><span>${sw.esc(l.item_name)} <small class="mut">${sw.peso(l.unit_price)} each</small></span><span>${sw.peso(l.qty * Number(l.unit_price))}</span></div>`;
      }).join('')}</div>
      ${o.status === 'pending' ? `
        <div class="od-check">
          <b>Before you mark it paid</b>
          <ol>
            <li>Open the Airbnb chat with <b>${guest}</b> and find the payment screenshot.</li>
            <li>Check it shows <b>${sw.peso(o.total)}</b> and the code <b>${ref}</b> in the payment note or the chat.</li>
          </ol>
        </div>
        <div class="od-acts">
          <wa-button class="sw-primary" data-paid="${ref}" ${state.busy === o.ref ? 'loading' : ''}><i slot="start" class="fa-solid fa-check"></i>Mark paid</wa-button>
          <wa-button class="sw-ghost danger" data-cancel="${ref}"><i slot="start" class="fa-solid fa-xmark"></i>Cancel order</wa-button>
          <span class="mut">Cancelling puts ${plural(pieces, 'item')} back on the shelf.</span>
        </div>` : ''}
      ${o.status === 'paid' ? `
        <div class="od-acts">
          <wa-button class="sw-primary" data-receipt="copy" data-ref="${ref}"><i slot="start" class="fa-solid fa-copy"></i>Copy receipt</wa-button>
          <wa-button class="sw-ghost" data-receipt="print" data-ref="${ref}"><i slot="start" class="fa-solid fa-print"></i>Print receipt</wa-button>
          <span class="mut">Copy, then paste the picture into the Airbnb chat with ${guest}.</span>
        </div>` : ''}`;
  }

  // ---------- Shopping list tab ----------
  // Active items below their target stock, in kiosk order, with how many to buy
  function shoppingList() {
    return state.items
      .filter(function (i) { return i.is_active && i.stock < i.par_level; })
      .slice()
      .sort(function (a, b) {
        const ca = a.categories ? a.categories.sort_order : 0;
        const cb = b.categories ? b.categories.sort_order : 0;
        return ca - cb || a.sort_order - b.sort_order;
      })
      .map(function (i) {
        return { cat: i.categories ? i.categories.name : 'Other', name: i.name, unit: i.unit_label, need: i.par_level - i.stock };
      });
  }

  function renderShoppingView() {
    const list = shoppingList();
    const total = list.reduce(function (s, l) { return s + l.need; }, 0);
    let lastCat = '';
    const rows = list.map(function (l) {
      const head = l.cat !== lastCat ? `<li class="shop-cat">${sw.esc(l.cat)}</li>` : '';
      lastCat = l.cat;
      return head + `<li><span>${sw.esc(l.name)} <span class="mut">${sw.esc(l.unit)}</span></span><b>${l.need}</b></li>`;
    }).join('');
    return `
      <div class="view-head">
        <div>
          <h1>Shopping list</h1>
          <p class="mut">${sw.esc(unitName(state.loc))} · everything below its target stock, and how many to buy to fill the shelf.</p>
        </div>
        ${list.length ? '<wa-button class="sw-primary" data-shop="copy"><i slot="start" class="fa-solid fa-copy"></i>Copy list</wa-button>' : ''}
      </div>
      <section class="panel">
        ${list.length
          ? `<p class="mut panel-note">${plural(total, 'piece')} in all</p><ul class="shop-list">${rows}</ul>`
          : '<p class="empty">Everything is at its target stock. Nothing to buy.</p>'}
      </section>`;
  }

  // ---------- Add / edit / delete items ----------
  function openItemForm(item) {
    if (!state.categories.length) {
      state.error = 'Categories have not loaded yet. Try again in a moment.';
      render();
      return;
    }
    editing = item || null;
    const it = item || {
      name: '', unit_label: '1 pack', price: '', category_id: state.categories[0].id,
      location_id: null, par_level: 10, icon: '', price_verified: true, is_active: true
    };
    const iconNow = it.icon || categoryIcon(it.category_id);
    const iconList = ICONS.some(function (x) { return x[0] === iconNow; }) ? ICONS : ICONS.concat([[iconNow, iconNow]]);

    dialog.innerHTML = `
      <div class="item-form">
        <h2>${item ? 'Edit item' : 'Add item'}</h2>
        <wa-input id="fName" label="Name" maxlength="80" value="${sw.esc(it.name)}" required></wa-input>
        <div class="form-row">
          <wa-input id="fUnit" label="Size" placeholder="e.g. 1 pack" maxlength="40" value="${sw.esc(it.unit_label)}" required></wa-input>
          <wa-input id="fPrice" type="number" label="Price (₱)" min="0" step="0.01" inputmode="decimal" value="${sw.esc(it.price)}" required></wa-input>
        </div>
        <div class="form-row">
          <label class="field">Category
            <select id="fCat">${state.categories.map(function (c) {
              return `<option value="${c.id}" ${c.id === it.category_id ? 'selected' : ''}>${sw.esc(c.name)}</option>`;
            }).join('')}</select>
          </label>
          <wa-input id="fPar" type="number" label="Target stock (full shelf)" min="1" step="1" inputmode="numeric" value="${sw.esc(it.par_level)}" required></wa-input>
        </div>
        <label class="field">Sold in
          <select id="fSoldIn">
            <option value="" ${it.location_id === null ? 'selected' : ''}>All units (shared)</option>
            ${state.locations.map(function (l) {
              return `<option value="${l.id}" ${l.id === it.location_id ? 'selected' : ''}>Only ${sw.esc(l.name)}</option>`;
            }).join('')}
          </select>
        </label>
        <label class="field">Icon
          <span class="icon-pick">
            <i id="fIconPreview" class="fa-solid ${sw.esc(iconNow)}"></i>
            <select id="fIcon">${iconList.map(function (x) {
              return `<option value="${sw.esc(x[0])}" ${x[0] === iconNow ? 'selected' : ''}>${sw.esc(x[1])}</option>`;
            }).join('')}</select>
          </span>
        </label>
        <label class="check"><input type="checkbox" id="fVerified" ${it.price_verified ? 'checked' : ''}>Price is confirmed</label>
        <label class="check"><input type="checkbox" id="fActive" ${it.is_active ? 'checked' : ''}>Show on the kiosk in ${sw.esc(unitName(state.loc))}</label>
        <p class="mut">${sw.esc(item
          ? 'Stock is not changed here. Use the − / + buttons or Fill in the stock list, then Save. Current stock in ' + unitName(state.loc) + ': ' + item.stock + '.'
          : 'New items start with 0 in stock in every unit that sells them. Count them in the stock list after adding, then Save.')}
          ${sw.esc('Target stock and the kiosk tick are for ' + unitName(state.loc) + ' (or for the one unit chosen in "Sold in").')}</p>
        <div class="form-acts">
          ${item ? '<wa-button size="small" class="sw-ghost danger" id="fDelete"><i slot="start" class="fa-solid fa-trash"></i>Delete</wa-button>' : ''}
          <span class="spacer"></span>
          <wa-button class="sw-ghost" id="fCancel">Cancel</wa-button>
          <wa-button class="sw-primary" id="fSave"><i slot="start" class="fa-solid fa-check"></i>Save</wa-button>
        </div>
      </div>`;
    dialog.showModal();
  }

  // Item form problems show in the pop-up (an empty message does nothing)
  function formError(message) {
    if (message) sw.alert({ tone: 'danger', title: 'Not saved', text: message });
  }

  function itemFailureMessage(error) {
    if (error.code === '23505') return 'An item with this name and size already exists.';
    if (error.code === '23503') return 'This item has sales or stock history, so it cannot be deleted. Untick "Show on the kiosk" to hide it in a unit instead.';
    if (error.code === '23514') return 'Check the price (0 or more) and target stock (1 or more).';
    if (error.code === '42501') return 'The database refused this change (permission). Tell the developer.';
    return 'That did not go through. Check the internet and try again.';
  }

  function setDialogBusy(on) {
    dialogBusy = on;
    ['fSave', 'fDelete', 'fCancel'].forEach(function (id) {
      const b = document.getElementById(id);
      if (b) b.disabled = on;
    });
    const save = document.getElementById('fSave');
    if (save) save.loading = on;
  }

  async function saveItem() {
    const text = function (id) {
      const v = document.getElementById(id).value;
      return String(v == null ? '' : v).trim();
    };
    const name = text('fName');
    const unit = text('fUnit');
    const priceText = text('fPrice');
    const price = Number(priceText);
    const par = Number(text('fPar'));
    const categoryId = Number(document.getElementById('fCat').value);

    formError('');
    if (!name || !unit) { formError('Enter a name and a size.'); return; }
    if (priceText === '' || !Number.isFinite(price) || price < 0) { formError('Enter a price of 0 or more.'); return; }
    if (!Number.isInteger(par) || par < 1) { formError('Target stock must be a whole number of 1 or more.'); return; }

    const soldIn = document.getElementById('fSoldIn').value;
    const locationId = soldIn ? Number(soldIn) : null;   // empty = shared by all units
    const targetUnit = locationId || state.loc;          // the unit whose target and kiosk tick this form sets
    const payload = {
      name: name,
      unit_label: unit,
      price: Math.round(price * 100) / 100,
      category_id: categoryId,
      location_id: locationId,
      icon: document.getElementById('fIcon').value,
      price_verified: document.getElementById('fVerified').checked
    };
    const perUnit = {
      par_level: par,
      is_active: document.getElementById('fActive').checked
    };

    const wasEditing = Boolean(editing);
    setDialogBusy(true);
    let res;
    let itemId = wasEditing ? editing.id : null;
    if (wasEditing) {
      res = await sw.db.from('items').update(payload).eq('id', itemId);
    } else {
      // New items go to the end of their category
      const last = state.allItems
        .filter(function (i) { return i.category_id === categoryId; })
        .reduce(function (m, i) { return Math.max(m, i.sort_order); }, 0);
      payload.sort_order = last + 1;
      res = await sw.db.from('items').insert(payload).select('id').single();
      if (!res.error) itemId = res.data.id;
    }
    // The database adds each unit's stock row when the item is saved; set this unit's target and kiosk tick
    if (!res.error) {
      res = await sw.db.from('location_items').update(perUnit).eq('location_id', targetUnit).eq('item_id', itemId);
    }
    setDialogBusy(false);
    if (res.error) { formError(itemFailureMessage(res.error)); return; }

    dialog.close();
    state.error = '';
    state.notice = (wasEditing ? 'Saved changes to ' : 'Added ') + name + '.';
    await refresh();
  }

  async function deleteItem() {
    if (!editing) return;
    const name = editing.name;
    const sure = await sw.confirm({ title: 'Delete ' + name + '?', text: 'This cannot be undone.', ok: 'Delete', danger: true });
    if (!sure) return;
    setDialogBusy(true);
    const res = await sw.db.from('items').delete().eq('id', editing.id);
    setDialogBusy(false);
    if (res.error) { formError(itemFailureMessage(res.error)); return; }

    dialog.close();
    state.error = '';
    state.notice = name + ' deleted.';
    await refresh();
  }

  dialog.addEventListener('click', function (e) {
    if (dialogBusy) return;
    const el = e.target.closest('#fSave, #fCancel, #fDelete');
    if (!el) return;
    if (el.id === 'fSave') saveItem();
    else if (el.id === 'fDelete') deleteItem();
    else dialog.close();
  });

  dialog.addEventListener('change', function (e) {
    if (e.target.id === 'fIcon') {
      document.getElementById('fIconPreview').className = 'fa-solid ' + e.target.value;
    }
  });

  // Esc closes the form, except while it is saving
  dialog.addEventListener('cancel', function (e) {
    if (dialogBusy) e.preventDefault();
  });

  dialog.addEventListener('close', function () {
    editing = null;
  });

  // ---------- Categories: add / rename / icon / order / delete ----------
  // One dialog with two screens: the list (catEditing = null) and the form ('new' or a category).
  const catDialog = document.createElement('dialog');
  catDialog.className = 'item-dialog';
  document.body.appendChild(catDialog);
  let catEditing = null;   // null = list, 'new' = adding, or the category being edited
  let catBusy = false;

  // Items (shown or hidden) that use this category
  const itemsIn = function (id) {
    return state.allItems.filter(function (i) { return i.category_id === id; }).length;
  };

  function openCategories() {
    catEditing = null;
    renderCatDialog();
    catDialog.showModal();
  }

  function renderCatDialog() {
    if (catEditing) { renderCatForm(); return; }
    const last = state.categories.length - 1;
    catDialog.innerHTML = `
      <div class="item-form">
        <h2>Categories</h2>
        <p class="mut">Guests see categories in this order. A category with no items stays hidden on the kiosk.</p>
        <div class="cat-list">${state.categories.map(function (c, n) {
          const name = sw.esc(c.name);
          return `<div class="cat-row">
            <span class="cat-ico"><i class="fa-solid ${sw.esc(c.icon || 'fa-box')}"></i></span>
            <span class="cat-name"><b>${name}</b><span class="mut">${plural(itemsIn(c.id), 'item')}</span></span>
            <span class="cat-acts">
              <button class="icon-btn" data-cmove="-1" data-cid="${c.id}" aria-label="Move ${name} up" ${n === 0 ? 'disabled' : ''}><i class="fa-solid fa-arrow-up"></i></button>
              <button class="icon-btn" data-cmove="1" data-cid="${c.id}" aria-label="Move ${name} down" ${n === last ? 'disabled' : ''}><i class="fa-solid fa-arrow-down"></i></button>
              <button class="icon-btn" data-cedit="${c.id}" aria-label="Edit ${name}"><i class="fa-solid fa-pen"></i></button>
            </span>
          </div>`;
        }).join('') || '<p class="empty">No categories yet.</p>'}</div>
        <div class="form-acts">
          <wa-button class="sw-ghost" id="cAdd"><i slot="start" class="fa-solid fa-plus"></i>Add category</wa-button>
          <span class="spacer"></span>
          <wa-button class="sw-primary" id="cClose"><i slot="start" class="fa-solid fa-check"></i>Done</wa-button>
        </div>
      </div>`;
  }

  function renderCatForm() {
    const isNew = catEditing === 'new';
    const c = isNew ? { name: '', icon: 'fa-box' } : catEditing;
    const count = isNew ? 0 : itemsIn(c.id);
    const iconNow = c.icon || 'fa-box';
    const iconList = ICONS.some(function (x) { return x[0] === iconNow; }) ? ICONS : ICONS.concat([[iconNow, iconNow]]);
    const note = isNew ? 'New categories go to the end of the list.'
      : count ? plural(count, 'item') + ' use this category (shown or hidden). Move them to another category or delete them before you can delete it.'
        : 'No items use this category, so it can be deleted.';

    catDialog.innerHTML = `
      <div class="item-form">
        <h2>${isNew ? 'Add category' : 'Edit category'}</h2>
        <wa-input id="cName" label="Name" maxlength="80" value="${sw.esc(c.name)}" required></wa-input>
        <label class="field">Icon
          <span class="icon-pick">
            <i id="cIconPreview" class="fa-solid ${sw.esc(iconNow)}"></i>
            <select id="cIcon">${iconList.map(function (x) {
              return `<option value="${sw.esc(x[0])}" ${x[0] === iconNow ? 'selected' : ''}>${sw.esc(x[1])}</option>`;
            }).join('')}</select>
          </span>
        </label>
        <p class="mut">${sw.esc(note)}</p>
        <div class="form-acts">
          ${!isNew && !count ? '<wa-button size="small" class="sw-ghost danger" id="cDelete"><i slot="start" class="fa-solid fa-trash"></i>Delete</wa-button>' : ''}
          <span class="spacer"></span>
          <wa-button class="sw-ghost" id="cBack">Back</wa-button>
          <wa-button class="sw-primary" id="cSave"><i slot="start" class="fa-solid fa-check"></i>Save</wa-button>
        </div>
      </div>`;
  }

  // Category problems show in the pop-up (an empty message does nothing)
  function catError(message) {
    if (message) sw.alert({ tone: 'danger', title: 'Not saved', text: message });
  }

  function catErrorMessage(error) {
    if (error.code === '23505') return 'A category with this name already exists.';
    if (error.code === '23503') return 'This category is still used by items or past orders, so it cannot be deleted.';
    if (error.code === '23514') return 'Check the name and try again.';
    if (error.code === '42501') return 'The database refused this change (permission). Tell the developer.';
    return 'That did not go through. Check the internet and try again.';
  }

  // An update or delete blocked by the database rules returns no error and no rows
  function catFailed(res) {
    if (res.error) return catErrorMessage(res.error);
    if (!res.data || !res.data.length) return catErrorMessage({ code: '42501' });
    return '';
  }

  function setCatBusy(on) {
    catBusy = on;
    ['cSave', 'cDelete', 'cBack', 'cAdd', 'cClose'].forEach(function (id) {
      const b = document.getElementById(id);
      if (b) b.disabled = on;
    });
    const save = document.getElementById('cSave');
    if (save) save.loading = on;
  }

  async function saveCategory() {
    const name = String(document.getElementById('cName').value || '').trim();
    const icon = document.getElementById('cIcon').value;
    catError('');
    if (!name) { catError('Enter a name.'); return; }

    const isNew = catEditing === 'new';
    setCatBusy(true);
    let res;
    if (isNew) {
      // New categories go to the end of the list
      const last = state.categories.reduce(function (m, c) { return Math.max(m, c.sort_order); }, 0);
      res = await sw.db.from('categories').insert({ name: name, icon: icon, sort_order: last + 1 }).select('id');
    } else {
      res = await sw.db.from('categories').update({ name: name, icon: icon }).eq('id', catEditing.id).select('id');
    }
    setCatBusy(false);
    const why = catFailed(res);
    if (why) { catError(why); return; }

    catEditing = null;
    state.error = '';
    state.notice = (isNew ? 'Added the category ' : 'Saved changes to the category ') + name + '.';
    await refresh();
    renderCatDialog();
  }

  async function deleteCategory() {
    const c = catEditing;
    if (!c || c === 'new' || itemsIn(c.id)) return;
    const sure = await sw.confirm({ title: 'Delete the category ' + c.name + '?', text: 'This cannot be undone.', ok: 'Delete', danger: true });
    if (!sure) return;
    setCatBusy(true);
    const res = await sw.db.from('categories').delete().eq('id', c.id).select('id');
    setCatBusy(false);
    const why = catFailed(res);
    if (why) { catError(why); return; }

    catEditing = null;
    state.error = '';
    state.notice = 'Category ' + c.name + ' deleted.';
    await refresh();
    renderCatDialog();
  }

  // Move one place up (-1) or down (+1), then number the whole list 1, 2, 3… so it stays tidy
  async function moveCategory(id, dir) {
    const order = state.categories.slice();
    const n = order.findIndex(function (c) { return c.id === id; });
    if (n < 0 || !order[n + dir]) return;
    const moving = order[n];
    order[n] = order[n + dir];
    order[n + dir] = moving;

    catError('');
    catBusy = true;
    let failed = '';
    for (let k = 0; k < order.length; k++) {
      if (order[k].sort_order === k + 1) continue;
      const res = await sw.db.from('categories').update({ sort_order: k + 1 }).eq('id', order[k].id).select('id');
      failed = catFailed(res);
      if (failed) break;
    }
    catBusy = false;
    await refresh();
    renderCatDialog();
    if (failed) catError('Could not save the new order. ' + failed);
  }

  catDialog.addEventListener('click', function (e) {
    if (catBusy) return;
    const el = e.target.closest('#cAdd, #cClose, #cSave, #cBack, #cDelete, [data-cedit], [data-cmove]');
    if (!el || el.disabled) return;
    if (el.id === 'cAdd') {
      catEditing = 'new';
      renderCatDialog();
    } else if (el.id === 'cClose') {
      catDialog.close();
    } else if (el.id === 'cSave') {
      saveCategory();
    } else if (el.id === 'cBack') {
      catEditing = null;
      renderCatDialog();
    } else if (el.id === 'cDelete') {
      deleteCategory();
    } else if (el.dataset.cedit) {
      catEditing = state.categories.find(function (c) { return c.id === Number(el.dataset.cedit); }) || null;
      renderCatDialog();
    } else if (el.dataset.cmove) {
      moveCategory(Number(el.dataset.cid), Number(el.dataset.cmove));
    }
  });

  catDialog.addEventListener('change', function (e) {
    if (e.target.id === 'cIcon') {
      document.getElementById('cIconPreview').className = 'fa-solid ' + e.target.value;
    }
  });

  // Esc closes the dialog, except while it is saving
  catDialog.addEventListener('cancel', function (e) {
    if (catBusy) e.preventDefault();
  });

  catDialog.addEventListener('close', function () {
    catEditing = null;
  });

  // ---------- Units (condos): add, rename, on/off, plain link, kiosk links ----------
  // One dialog with two screens: the list (unitEditing = null) and the form ('new' or a unit).
  const unitDialog = document.createElement('dialog');
  unitDialog.className = 'item-dialog';
  document.body.appendChild(unitDialog);
  let unitEditing = null;
  let unitBusy = false;

  function renderUnitDialog() {
    if (unitEditing) { renderUnitForm(); return; }
    unitDialog.innerHTML = `
      <div class="item-form">
        <h2>Units</h2>
        <p class="mut">Each unit's kiosk opens from its own secret link. Put the link (or a QR code of it) on that unit's tablet. "New link" makes a fresh one, and the old link stops working.</p>
        <div class="cat-list">${state.locations.map(function (l) {
          const name = sw.esc(l.name);
          return `<div class="unit-row">
            <span class="cat-name"><b>${name}</b><span class="mut">${l.is_default ? 'The plain link (no key) also opens this unit' : 'Opens only from its secret link'}${l.is_active ? '' : ' · kiosk off'}</span></span>
            <span class="cat-acts">
              <button class="mini-btn" data-ulink="${l.id}"><i class="fa-solid fa-copy"></i> Copy kiosk link</button>
              <button class="icon-btn" data-ukey="${l.id}" aria-label="Make a new link for ${name}" title="New link"><i class="fa-solid fa-rotate"></i></button>
              <button class="icon-btn" data-uedit="${l.id}" aria-label="Edit ${name}"><i class="fa-solid fa-pen"></i></button>
            </span>
          </div>`;
        }).join('') || '<p class="empty">No units yet.</p>'}</div>
        <div class="form-acts">
          <wa-button class="sw-ghost" id="uAdd"><i slot="start" class="fa-solid fa-plus"></i>Add unit</wa-button>
          <span class="spacer"></span>
          <wa-button class="sw-primary" id="uClose"><i slot="start" class="fa-solid fa-check"></i>Done</wa-button>
        </div>
      </div>`;
  }

  function renderUnitForm() {
    const isNew = unitEditing === 'new';
    const u = isNew ? { name: '', is_default: false, is_active: true } : unitEditing;
    unitDialog.innerHTML = `
      <div class="item-form">
        <h2>${isNew ? 'Add unit' : 'Edit unit'}</h2>
        <wa-input id="uName" label="Name" placeholder="e.g. Seawind T5 · 6-J" maxlength="80" value="${sw.esc(u.name)}" required></wa-input>
        <label class="check"><input type="checkbox" id="uActive" ${u.is_active ? 'checked' : ''}>Kiosk is on (guests can order)</label>
        <label class="check"><input type="checkbox" id="uDefault" ${u.is_default ? 'checked' : ''}>The plain link (no key) opens this unit</label>
        <p class="mut">${isNew
          ? 'A new unit starts with every shared item at 0 in stock. Pick it in the header and count its shelf on the Stock tab.'
          : 'Only one unit can open from the plain link. Ticking it here moves it from the other unit.'}</p>
        <div class="form-acts">
          <span class="spacer"></span>
          <wa-button class="sw-ghost" id="uBack">Back</wa-button>
          <wa-button class="sw-primary" id="uSave"><i slot="start" class="fa-solid fa-check"></i>Save</wa-button>
        </div>
      </div>`;
  }

  // An update blocked by the database rules returns no error and no rows
  function unitFailed(res) {
    if (res.error && res.error.code === '23505') return 'A unit with this name already exists.';
    if (res.error && res.error.code === '23514') return 'Enter a name of 1 to 80 characters.';
    if (res.error) return 'That did not go through. Check the internet and try again.';
    if (!res.data || !res.data.length) return 'The database refused this change (permission). Tell the developer.';
    return '';
  }

  function setUnitBusy(on) {
    unitBusy = on;
    ['uSave', 'uBack', 'uAdd', 'uClose'].forEach(function (id) {
      const b = document.getElementById(id);
      if (b) b.disabled = on;
    });
    const save = document.getElementById('uSave');
    if (save) save.loading = on;
  }

  async function saveUnit() {
    const name = String(document.getElementById('uName').value || '').trim();
    const active = document.getElementById('uActive').checked;
    const makeDefault = document.getElementById('uDefault').checked;
    if (!name) { sw.alert({ tone: 'danger', title: 'Not saved', text: 'Enter a name.' }); return; }

    const isNew = unitEditing === 'new';
    setUnitBusy(true);
    let why = '';
    // Only one unit opens from the plain link: clear it on the other unit first
    if (makeDefault) {
      const others = state.locations.filter(function (l) { return l.is_default && (isNew || l.id !== unitEditing.id); });
      for (const l of others) {
        why = unitFailed(await sw.db.from('locations').update({ is_default: false }).eq('id', l.id).select('id'));
        if (why) break;
      }
    }
    if (!why) {
      const fields = { name: name, is_active: active, is_default: makeDefault };
      if (isNew) {
        fields.sort_order = state.locations.reduce(function (m, l) { return Math.max(m, l.sort_order); }, 0) + 1;
        why = unitFailed(await sw.db.from('locations').insert(fields).select('id'));
      } else {
        why = unitFailed(await sw.db.from('locations').update(fields).eq('id', unitEditing.id).select('id'));
      }
    }
    setUnitBusy(false);
    if (why) {
      sw.alert({ tone: 'danger', title: 'Not saved', text: why });
      refresh();
      return;
    }

    unitEditing = null;
    state.notice = (isNew ? 'Added the unit ' : 'Saved changes to ') + name + '.';
    await refresh();
    renderUnitDialog();
  }

  async function copyKioskLink(l) {
    if (!l) return;
    const link = kioskLink(l);
    try {
      await navigator.clipboard.writeText(link);
      sw.alert({ tone: 'success', title: 'Kiosk link copied', text: l.name + ': ' + link });
    } catch (e) {
      sw.alert({ title: 'Kiosk link for ' + l.name, text: link });
    }
  }

  async function newKioskLink(l) {
    if (!l) return;
    const sure = await sw.confirm({
      title: 'Make a new link for ' + l.name + '?',
      text: 'The old link stops working right away. Put the new link on the unit\'s tablet.',
      ok: 'Make new link',
      danger: true
    });
    if (!sure) return;
    unitBusy = true;
    const res = await sw.db.rpc('reset_kiosk_key', { p_location_id: l.id });
    unitBusy = false;
    if (res.error) {
      sw.alert({ tone: 'danger', title: 'Not changed', text: 'That did not go through. Check the internet and try again.' });
      return;
    }
    await refresh();
    renderUnitDialog();
    copyKioskLink(unitById(l.id));
  }

  unitDialog.addEventListener('click', function (e) {
    if (unitBusy) return;
    const el = e.target.closest('#uAdd, #uClose, #uSave, #uBack, [data-ulink], [data-ukey], [data-uedit]');
    if (!el || el.disabled) return;
    const id = Number(el.dataset.ulink || el.dataset.ukey || el.dataset.uedit);
    if (el.id === 'uAdd') {
      unitEditing = 'new';
      renderUnitDialog();
    } else if (el.id === 'uClose') {
      unitDialog.close();
    } else if (el.id === 'uSave') {
      saveUnit();
    } else if (el.id === 'uBack') {
      unitEditing = null;
      renderUnitDialog();
    } else if (el.dataset.ulink) {
      copyKioskLink(unitById(id));
    } else if (el.dataset.ukey) {
      newKioskLink(unitById(id));
    } else if (el.dataset.uedit) {
      unitEditing = unitById(id) || null;
      renderUnitDialog();
    }
  });

  // Esc closes the dialog, except while it is saving
  unitDialog.addEventListener('cancel', function (e) {
    if (unitBusy) e.preventDefault();
  });

  unitDialog.addEventListener('close', function () {
    unitEditing = null;
  });

  unitsBtn.addEventListener('click', function () {
    unitEditing = null;
    renderUnitDialog();
    unitDialog.showModal();
  });

  // Header unit picker: Stock and Shopping list follow it; unsaved counts would be lost
  unitPick.addEventListener('change', async function () {
    const next = Number(unitPick.value);
    if (state.busy) { unitPick.value = String(state.loc); return; }
    const unsaved = Object.keys(state.counts).length;
    if (unsaved) {
      const sure = await sw.confirm({
        title: 'Switch unit?',
        text: 'You have ' + plural(unsaved, 'unsaved count') + ' in ' + unitName(state.loc) + '. They will be lost.',
        ok: 'Switch',
        cancel: 'Stay',
        danger: true
      });
      if (!sure) { unitPick.value = String(state.loc); return; }
    }
    setUnit(next);
  });

  // ---------- Actions ----------
  async function act(key, call, doneMessage) {
    state.busy = key;
    state.error = '';
    state.notice = '';
    render();
    const res = await call();
    state.busy = '';
    if (res.error) {
      state.error = res.error.code === 'P0001'
        ? res.error.message
        : 'That did not go through. Check the internet and try again.';
      render();
      return;
    }
    state.notice = doneMessage;
    await refresh();
  }

  app.addEventListener('click', function (e) {
    const el = e.target.closest('[data-view], [data-ifilter], [data-group], [data-step], [data-fill], [data-counts], [data-ofilter], [data-order], [data-shop], [data-cats], [data-receipt], [data-edit], [data-paid], [data-cancel]');
    if (!el || el.disabled || state.busy) return;
    const d = el.dataset;

    if (d.view) {
      showView(d.view);
    } else if (d.ifilter) {
      state.itemFilter = d.ifilter;
      render();
    } else if (d.group) {
      state.closed[d.group] = !state.closed[d.group];
      render();
    } else if (d.step) {
      const id = Number(d.id);
      setCount(id, Math.max(0, countOf(id) + Number(d.step)));
    } else if (d.fill) {
      const item = itemById(Number(d.fill));
      if (item) setCount(item.id, item.par_level);
    } else if (d.counts) {
      if (d.counts === 'save') {
        saveCounts();
      } else {
        state.counts = {};
        render();
      }
    } else if (d.ofilter) {
      state.orderFilter = d.ofilter;
      state.search = '';
      render();
    } else if (d.order) {
      state.selected = d.order;
      render();
      if (window.matchMedia('(max-width: 900px)').matches) {
        document.getElementById('orderDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } else if (d.shop) {
      copyShoppingList();
    } else if (d.cats) {
      openCategories();
    } else if (d.receipt) {
      const order = state.orders.find(function (o) { return o.ref === d.ref; });
      if (order && d.receipt === 'copy') copyReceipt(order);
      else if (order) printReceipt(order);
    } else if (d.edit) {
      openItemForm(d.edit === 'new' ? null : itemById(Number(d.edit)));
    } else if (d.paid) {
      act(d.paid, function () { return sw.db.rpc('mark_order_paid', { p_ref: d.paid }); }, 'Order ' + d.paid + ' marked as paid.');
    } else if (d.cancel) {
      const ref = d.cancel;
      sw.confirm({ title: 'Cancel order ' + ref + '?', text: 'Its items go back into stock.', ok: 'Cancel order', cancel: 'Keep order', danger: true })
        .then(function (sure) {
          if (sure) act(ref, function () { return sw.db.rpc('cancel_order', { p_ref: ref, p_note: null }); }, 'Order ' + ref + ' cancelled and stock put back.');
        });
    }
  });

  // Copy the shopping list as plain text (for a note or a chat)
  async function copyShoppingList() {
    const list = shoppingList();
    const total = list.reduce(function (s, l) { return s + l.need; }, 0);
    const day = new Date().toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
    const lines = ['Stillwood Mini Pantry – ' + unitName(state.loc) + ' – shopping list (' + day + ')'];
    let lastCat = '';
    list.forEach(function (l) {
      if (l.cat !== lastCat) { lines.push('', l.cat); lastCat = l.cat; }
      lines.push('- ' + l.name + ' (' + l.unit + '): ' + l.need);
    });
    lines.push('', 'Total: ' + total + ' piece' + (total === 1 ? '' : 's'));

    state.error = '';
    state.notice = '';
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      state.notice = 'Shopping list copied. Paste it into a note or chat.';
    } catch (e) {
      state.error = 'Could not copy on this device. Take a screenshot of the list instead.';
    }
    render();
  }

  // ---------- Receipt for paid orders: copy as a picture or print ----------
  // Drawn on a canvas so it can be pasted into the Airbnb chat as an image.
  async function receiptCanvas(o) {
    const lines = o.order_items || [];
    const W = 600;
    const pad = 40;
    const rowH = 50;
    const top = 262;                                  // first item row
    const end = top + lines.length * rowH;            // after the last item row
    const H = end + 140;
    const scale = 2;                                  // sharp on phones
    const SERIF = '"Cormorant Garamond", Georgia, serif';
    const SANS = '"Jost", system-ui, sans-serif';
    const INK = '#3b2517', MUTE = '#7a6151', LINE = '#eadcc9', BROWN = '#7a4f2e', OK = '#5b7a3e';

    // Use the page fonts when they are ready; carry on quietly if not
    await Promise.all([
      document.fonts.load('600 34px "Cormorant Garamond"'),
      document.fonts.load('700 30px "Cormorant Garamond"'),
      document.fonts.load('400 16px "Jost"'),
      document.fonts.load('600 16px "Jost"')
    ]).catch(function () {});

    const canvas = document.createElement('canvas');
    canvas.width = W * scale;
    canvas.height = H * scale;
    const g = canvas.getContext('2d');
    g.scale(scale, scale);
    const text = function (s, x, y, font, color, align, maxWidth) {
      g.font = font;
      g.fillStyle = color;
      g.textAlign = align || 'left';
      if (maxWidth) g.fillText(s, x, y, maxWidth);
      else g.fillText(s, x, y);
    };
    const rule = function (y) {
      g.fillStyle = LINE;
      g.fillRect(pad, y, W - pad * 2, 1);
    };

    g.fillStyle = '#fffdf9';
    g.fillRect(0, 0, W, H);

    // Brand
    text('STILLWOOD', W / 2, 62, '600 34px ' + SERIF, INK, 'center');
    text('STAY AT SEAWIND', W / 2, 86, '500 12px ' + SANS, BROWN, 'center');
    text('Mini Pantry receipt · ' + unitName(o.location_id), W / 2, 116, '400 16px ' + SANS, MUTE, 'center', W - pad * 2);
    rule(140);

    // Order
    text(o.ref, pad, 186, '700 30px ' + SERIF, INK);
    text('PAID', W - pad, 186, '600 16px ' + SANS, OK, 'right');
    text(o.guest_name + ' · paid ' + when(o.paid_at || o.created_at), pad, 212, '400 15px ' + SANS, MUTE, 'left', W - pad * 2);
    rule(232);

    // Items
    lines.forEach(function (l, n) {
      const y = top + n * rowH;
      text(l.qty + '× ' + l.item_name, pad, y, '400 17px ' + SANS, INK, 'left', W - pad * 2 - 110);
      text(sw.peso(l.unit_price) + ' each', pad, y + 20, '400 13px ' + SANS, MUTE);
      text(sw.peso(l.qty * Number(l.unit_price)), W - pad, y, '500 17px ' + SANS, INK, 'right');
    });

    // Total
    rule(end - 6);
    text('Total', pad, end + 34, '700 26px ' + SERIF, INK);
    text(sw.peso(o.total), W - pad, end + 34, '700 26px ' + SERIF, INK, 'right');
    text('Thank you for your order!', W / 2, end + 96, '400 15px ' + SANS, MUTE, 'center');
    return canvas;
  }

  function receiptBlob(o) {
    return receiptCanvas(o).then(function (canvas) {
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('No picture'));
        }, 'image/png');
      });
    });
  }

  // Download a file (used when the device cannot copy pictures)
  function saveFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  async function copyReceipt(o) {
    const blob = receiptBlob(o);   // started right away, inside the tap, so phones allow the copy
    try {
      if (!window.ClipboardItem || !navigator.clipboard || !navigator.clipboard.write) throw new Error('No picture copy');
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
      state.notice = 'Receipt for ' + o.ref + ' copied. Paste it into the Airbnb chat with ' + o.guest_name + '.';
    } catch (e) {
      try {
        saveFile(await blob, 'Stillwood-receipt-' + o.ref + '.png');
        state.notice = 'This device cannot copy pictures, so the receipt was saved as an image. Attach it in the Airbnb chat.';
      } catch (e2) {
        state.error = 'Could not make the receipt picture. Try Print receipt instead.';
      }
    }
    render();
  }

  // Print only the receipt picture (the rest of the page is hidden while printing)
  async function printReceipt(o) {
    let blob;
    try {
      blob = await receiptBlob(o);
    } catch (e) {
      state.error = 'Could not make the receipt. Try again.';
      render();
      return;
    }
    const url = URL.createObjectURL(blob);
    const area = document.createElement('div');
    area.className = 'print-area';
    const img = new Image();
    img.alt = 'Receipt ' + o.ref;
    area.appendChild(img);
    document.body.appendChild(area);
    window.addEventListener('afterprint', function () {
      area.remove();
      URL.revokeObjectURL(url);
    }, { once: true });
    img.onload = function () { window.print(); };
    img.src = url;
  }

  // Typing: searches update only their list so the box keeps focus; count boxes update in place
  app.addEventListener('input', function (e) {
    const t = e.target;
    if (t.id === 'orderSearch') {
      state.search = t.value;
      document.getElementById('orderList').innerHTML = renderOrderList();
      const seg = app.querySelector('.seg');
      if (seg) seg.classList.toggle('muted', Boolean(state.search.trim()));
    } else if (t.id === 'itemSearch') {
      state.itemSearch = t.value;
      document.getElementById('stockList').innerHTML = renderStockList();
    } else if (t.dataset && t.dataset.count) {
      const v = Number(t.value);
      if (t.value !== '' && Number.isInteger(v) && v >= 0) setCount(Number(t.dataset.count), v);
    }
  });

  // A count box left empty or with a wrong number goes back to the last good count
  app.addEventListener('change', function (e) {
    const t = e.target;
    if (t.id === 'orderUnit') {
      state.orderUnit = Number(t.value) || 0;
      state.selected = '';
      render();
      return;
    }
    if (t.dataset && t.dataset.count) t.value = countOf(Number(t.dataset.count));
  });

  // ---------- Start ----------
  async function start() {
    if (!sw.ready) {
      app.innerHTML = '<div class="state">' + callout('warning', 'This page is not set up yet. Add the Supabase project URL and anon key in js/config.js.') + '</div>';
      return;
    }
    const s = await sw.db.auth.getSession();
    if (s.data && s.data.session) await enter();
    else renderLogin('');
  }

  start();
})();
