// Stillwood Mini Pantry – owner screen.
// Hidden page, Supabase email + password login, owner account only (is_admin()).
(function () {
  const sw = window.sw;
  const app = document.getElementById('app');
  const signOutBtn = document.getElementById('signOut');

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
    items: [],
    orders: [],
    categories: [],
    filter: 'pending',   // 'pending' | 'paid' | 'cancelled' | 'all'
    search: '',          // order search text (code or guest name)
    showShopping: false, // shopping list panel open
    busy: '',            // key of the action running right now
    error: '',
    notice: ''
  };
  let refreshTimer = null;

  const FILTER_LABELS = { pending: 'Waiting', paid: 'Paid', cancelled: 'Cancelled', all: 'All' };
  const isLow = function (i) { return i.stock <= Math.ceil(i.par_level * 0.3); };
  const sumTotals = function (list) { return list.reduce(function (s, o) { return s + o.total; }, 0); };
  const when = function (iso) {
    return new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };
  const callout = function (variant, text) {
    const icon = variant === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation';
    return `<wa-callout variant="${variant}" appearance="filled-outlined" size="small"><i slot="icon" class="fa-solid ${icon}"></i>${sw.esc(text)}</wa-callout>`;
  };

  // ---------- Sign in ----------
  function renderLogin(message) {
    signOutBtn.hidden = true;
    app.innerHTML = `
      <form class="login panel" id="loginForm">
        <h2>Owner sign in</h2>
        <wa-input id="email" type="email" label="Email" autocomplete="username" required></wa-input>
        <wa-input id="password" type="password" label="Password" autocomplete="current-password" password-toggle required></wa-input>
        ${message ? callout('danger', message) : ''}
        <wa-button class="sw-primary" type="submit" id="loginBtn"><i slot="start" class="fa-solid fa-right-to-bracket"></i>Sign in</wa-button>
      </form>`;
    document.getElementById('loginForm').addEventListener('submit', signIn);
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
    app.innerHTML = '<div class="state"><wa-spinner></wa-spinner><p>Loading…</p></div>';
    await refresh();

    // Keep orders fresh, but never while the owner is typing a stock count
    clearInterval(refreshTimer);
    refreshTimer = setInterval(function () {
      const typing = document.activeElement && document.activeElement.matches('input');
      if (!state.busy && !typing && !dialog.open) refresh();
    }, 60000);
  }

  signOutBtn.addEventListener('click', async function () {
    clearInterval(refreshTimer);
    if (dialog.open) dialog.close();
    await sw.db.auth.signOut();
    renderLogin('');
  });

  // ---------- Data ----------
  async function refresh() {
    const r = await Promise.all([
      sw.db.from('items')
        .select('id, category_id, name, unit_label, price, stock, par_level, icon, price_verified, is_active, sort_order, categories(name, sort_order)')
        .order('category_id')
        .order('sort_order'),
      sw.db.from('orders')
        .select('id, ref, guest_name, total, status, created_at, paid_at, order_items(item_name, qty, unit_price)')
        .order('created_at', { ascending: false })
        .limit(300),
      sw.db.from('categories')
        .select('id, name, icon, sort_order')
        .order('sort_order')
    ]);
    if (r[0].error || r[1].error || r[2].error) {
      state.error = 'Could not load the latest data. Check the internet and try again.';
      render();
      return;
    }
    state.error = '';
    state.items = r[0].data.map(function (i) { return Object.assign({}, i, { price: Number(i.price) }); });
    state.orders = r[1].data.map(function (o) { return Object.assign({}, o, { total: Number(o.total) }); });
    state.categories = r[2].data;
    render();
  }

  // ---------- Screen ----------
  function renderOrder(o) {
    const lines = (o.order_items || []).map(function (l) { return l.qty + '× ' + sw.esc(l.item_name); }).join(', ');
    const badge = o.status === 'paid'
      ? '<span class="flag ok"><i class="fa-solid fa-check"></i>Paid</span>'
      : o.status === 'cancelled'
        ? '<span class="flag">Cancelled</span>'
        : '<span class="flag low">Guest says paid · check proof in Airbnb chat</span>';
    const actions = o.status !== 'pending' ? '' : `
      <div class="acts">
        <wa-button size="small" class="sw-primary" data-paid="${sw.esc(o.ref)}" ${state.busy === o.ref ? 'loading' : ''}><i slot="start" class="fa-solid fa-check"></i>Mark paid</wa-button>
        <wa-button size="small" class="sw-ghost" data-cancel="${sw.esc(o.ref)}"><i slot="start" class="fa-solid fa-xmark"></i>Cancel</wa-button>
      </div>`;
    return `<div class="order">
      <div class="order-top">
        <div><b>${sw.esc(o.ref)}</b> · ${sw.esc(o.guest_name)} <span class="mut">${when(o.created_at)}</span></div>
        <span class="price">${sw.peso(o.total)}</span>
      </div>
      <small>${lines}</small>
      <div class="order-foot">${badge}${actions}</div>
    </div>`;
  }

  function renderRow(i) {
    const low = isLow(i);
    const pct = Math.min(100, Math.round(i.stock / i.par_level * 100));
    const flag = i.stock === 0 ? '<br><span class="flag low">Sold out</span>' : low ? '<br><span class="flag low">Low</span>' : '';
    return `<tr class="${low ? 'low' : ''}">
      <td>${sw.esc(i.name)} <span class="mut">${sw.esc(i.unit_label)}</span><button class="link-btn" data-edit="${i.id}" aria-label="Edit ${sw.esc(i.name)}"><i class="fa-solid fa-pen"></i>Edit</button><br>
        <span class="mut">${sw.esc(i.categories ? i.categories.name : '')}${i.price_verified ? '' : ' · price to verify'}</span></td>
      <td class="n hide-s">${sw.peso(i.price)}</td>
      <td class="n">${i.stock} / ${i.par_level}${flag}</td>
      <td class="hide-s"><div class="meter"><i style="width:${pct}%"></i></div></td>
      <td class="n"><div class="stock-edit">
        <input type="number" min="0" step="1" inputmode="numeric" id="count-${i.id}" value="${i.stock}" aria-label="New count for ${sw.esc(i.name)}">
        <wa-button size="small" class="sw-ghost" data-save="${i.id}" ${state.busy === 'item-' + i.id ? 'loading' : ''}>Save</wa-button>
        <wa-button size="small" class="sw-primary" data-refill="${i.id}" title="Set to ${i.par_level}">Refill</wa-button>
      </div></td>
    </tr>`;
  }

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

  function renderShopping() {
    const list = shoppingList();
    const total = list.reduce(function (s, l) { return s + l.need; }, 0);
    let lastCat = '';
    const rows = list.map(function (l) {
      const head = l.cat !== lastCat ? `<li class="shop-cat">${sw.esc(l.cat)}</li>` : '';
      lastCat = l.cat;
      return head + `<li><span>${sw.esc(l.name)} <span class="mut">${sw.esc(l.unit)}</span></span><b>${l.need}</b></li>`;
    }).join('');
    return `<section class="panel">
      <div class="panel-head">
        <h2>Shopping list</h2>
        <div class="acts">
          ${list.length ? '<wa-button size="small" class="sw-primary" data-shop="copy"><i slot="start" class="fa-solid fa-copy"></i>Copy list</wa-button>' : ''}
          <wa-button size="small" class="sw-ghost" data-shop="close"><i slot="start" class="fa-solid fa-xmark"></i>Close</wa-button>
        </div>
      </div>
      ${list.length
        ? `<p class="mut panel-note">Everything below its target stock, and how many to buy to fill the shelf · ${total} piece${total === 1 ? '' : 's'} in all</p><ul class="shop-list">${rows}</ul>`
        : '<p class="empty">Everything is at its target stock. Nothing to buy.</p>'}
    </section>`;
  }

  // Orders panel body: a search across all loaded orders, otherwise the chosen tab
  function renderOrderList() {
    const q = state.search.trim().toLowerCase();
    const list = q
      ? state.orders.filter(function (o) { return o.ref.toLowerCase().includes(q) || o.guest_name.toLowerCase().includes(q); })
      : state.orders.filter(function (o) { return state.filter === 'all' || o.status === state.filter; });
    if (list.length) return list.map(renderOrder).join('');
    return q
      ? `<p class="empty">No order matches "${sw.esc(state.search.trim())}" in the latest ${state.orders.length} orders.</p>`
      : '<p class="empty">No orders here.</p>';
  }

  function render() {
    const weekAgo = Date.now() - 7 * 86400000;
    const paidWeek = state.orders.filter(function (o) { return o.status === 'paid' && o.paid_at && new Date(o.paid_at).getTime() >= weekAgo; });
    const pending = state.orders.filter(function (o) { return o.status === 'pending'; });
    const active = state.items.filter(function (i) { return i.is_active; });
    const low = active.filter(isLow);
    const shelf = active.reduce(function (s, i) { return s + i.stock * i.price; }, 0);
    const sorted = active.slice().sort(function (a, b) { return a.stock / a.par_level - b.stock / b.par_level; });
    const hidden = state.items.filter(function (i) { return !i.is_active; });

    app.innerHTML = `
      <div class="owner">
        ${state.error ? callout('danger', state.error) : ''}
        ${state.notice ? callout('success', state.notice) : ''}
        <div class="kpis">
          <div class="kpi"><span>Paid, last 7 days</span><b>${sw.peso(sumTotals(paidWeek))}</b></div>
          <div class="kpi ${pending.length ? 'alert' : ''}"><span>Waiting for payment proof</span><b>${pending.length} · ${sw.peso(sumTotals(pending))}</b></div>
          <div class="kpi ${low.length ? 'alert' : ''}"><span>Low or sold out</span><b>${low.length} item${low.length === 1 ? '' : 's'}</b></div>
          <div class="kpi"><span>Stock on shelf, at selling price</span><b>${sw.peso(shelf)}</b></div>
        </div>
        ${state.showShopping ? renderShopping() : ''}
        <div class="cols">
          <section class="panel">
            <div class="panel-head">
              <h2>Inventory</h2>
              <div class="acts">
                <wa-button size="small" class="sw-ghost" data-shop="open"><i slot="start" class="fa-solid fa-cart-shopping"></i>Shopping list</wa-button>
                <wa-button size="small" class="sw-primary" data-edit="new"><i slot="start" class="fa-solid fa-plus"></i>Add item</wa-button>
              </div>
            </div>
            <p class="mut panel-note">Most urgent first · full bar = target stock</p>
            <div class="scroll"><table>
              <thead><tr><th>Item</th><th class="hide-s">Price</th><th>Stock</th><th class="hide-s">Level</th><th></th></tr></thead>
              <tbody>${sorted.map(renderRow).join('')}</tbody>
            </table></div>
            ${hidden.length ? `<details class="hidden-items">
              <summary>Hidden from the kiosk (${hidden.length})</summary>
              <ul>${hidden.map(function (i) {
                return `<li><span>${sw.esc(i.name)} <span class="mut">${sw.esc(i.unit_label)}</span></span><button class="link-btn" data-edit="${i.id}" aria-label="Edit ${sw.esc(i.name)}"><i class="fa-solid fa-pen"></i>Edit</button></li>`;
              }).join('')}</ul>
            </details>` : ''}
          </section>
          <section class="panel">
            <div class="panel-head">
              <h2>Orders</h2>
              <div class="tabs${state.search.trim() ? ' muted' : ''}">${Object.keys(FILTER_LABELS).map(function (f) {
                return `<button class="tab ${state.filter === f ? 'on' : ''}" data-filter="${f}">${FILTER_LABELS[f]}</button>`;
              }).join('')}</div>
            </div>
            <div class="order-search">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="search" id="orderSearch" placeholder="Find an order code or guest name" value="${sw.esc(state.search)}" autocomplete="off" aria-label="Find an order code or guest name">
            </div>
            <div id="orderList">${renderOrderList()}</div>
          </section>
        </div>
      </div>`;
  }

  // ---------- Add / edit / delete items ----------
  const categoryIcon = function (id) {
    const c = state.categories.find(function (x) { return x.id === Number(id); });
    return c && c.icon ? c.icon : 'fa-box';
  };

  function openItemForm(item) {
    if (!state.categories.length) {
      state.error = 'Categories have not loaded yet. Try again in a moment.';
      render();
      return;
    }
    editing = item || null;
    const it = item || {
      name: '', unit_label: '1 pack', price: '', category_id: state.categories[0].id,
      par_level: 10, icon: '', price_verified: true, is_active: true
    };
    const iconNow = it.icon || categoryIcon(it.category_id);
    const iconList = ICONS.some(function (x) { return x[0] === iconNow; }) ? ICONS : ICONS.concat([[iconNow, iconNow]]);

    dialog.innerHTML = `
      <div class="item-form">
        <h2>${item ? 'Edit item' : 'Add item'}</h2>
        <div class="form-error" id="itemError" hidden></div>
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
        <label class="field">Icon
          <span class="icon-pick">
            <i id="fIconPreview" class="fa-solid ${sw.esc(iconNow)}"></i>
            <select id="fIcon">${iconList.map(function (x) {
              return `<option value="${sw.esc(x[0])}" ${x[0] === iconNow ? 'selected' : ''}>${sw.esc(x[1])}</option>`;
            }).join('')}</select>
          </span>
        </label>
        <label class="check"><input type="checkbox" id="fVerified" ${it.price_verified ? 'checked' : ''}>Price is confirmed</label>
        <label class="check"><input type="checkbox" id="fActive" ${it.is_active ? 'checked' : ''}>Show on the guest kiosk</label>
        <p class="mut">${item
          ? 'Stock is not changed here. Use Save or Refill in the inventory list. Current stock: ' + item.stock + '.'
          : 'New items start with 0 in stock. Use Save or Refill in the inventory list after adding.'}</p>
        <div class="form-acts">
          ${item ? '<wa-button size="small" class="sw-ghost danger" id="fDelete"><i slot="start" class="fa-solid fa-trash"></i>Delete</wa-button>' : ''}
          <span class="spacer"></span>
          <wa-button class="sw-ghost" id="fCancel">Cancel</wa-button>
          <wa-button class="sw-primary" id="fSave"><i slot="start" class="fa-solid fa-check"></i>Save</wa-button>
        </div>
      </div>`;
    dialog.showModal();
  }

  function formError(message) {
    const box = document.getElementById('itemError');
    if (!box) return;
    box.textContent = message;
    box.hidden = !message;
  }

  function itemErrorMessage(error) {
    if (error.code === '23505') return 'An item with this name and size already exists.';
    if (error.code === '23503') return 'This item has sales or stock history, so it cannot be deleted. Untick "Show on the guest kiosk" to hide it instead.';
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

    const payload = {
      name: name,
      unit_label: unit,
      price: Math.round(price * 100) / 100,
      category_id: categoryId,
      par_level: par,
      icon: document.getElementById('fIcon').value,
      price_verified: document.getElementById('fVerified').checked,
      is_active: document.getElementById('fActive').checked
    };

    const wasEditing = Boolean(editing);
    setDialogBusy(true);
    let res;
    if (wasEditing) {
      res = await sw.db.from('items').update(payload).eq('id', editing.id);
    } else {
      // New items go to the end of their category
      const last = state.items
        .filter(function (i) { return i.category_id === categoryId; })
        .reduce(function (m, i) { return Math.max(m, i.sort_order); }, 0);
      payload.sort_order = last + 1;
      res = await sw.db.from('items').insert(payload);
    }
    setDialogBusy(false);
    if (res.error) { formError(itemErrorMessage(res.error)); return; }

    dialog.close();
    state.error = '';
    state.notice = (wasEditing ? 'Saved changes to ' : 'Added ') + name + '.';
    await refresh();
  }

  async function deleteItem() {
    if (!editing) return;
    const name = editing.name;
    if (!window.confirm('Delete ' + name + ' for good? This cannot be undone.')) return;
    setDialogBusy(true);
    const res = await sw.db.from('items').delete().eq('id', editing.id);
    setDialogBusy(false);
    if (res.error) { formError(itemErrorMessage(res.error)); return; }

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
    const el = e.target.closest('[data-filter], [data-shop], [data-edit], [data-paid], [data-cancel], [data-save], [data-refill]');
    if (!el || el.disabled || state.busy) return;
    const d = el.dataset;

    if (d.filter) {
      state.filter = d.filter;
      state.search = '';
      render();
    } else if (d.shop) {
      if (d.shop === 'copy') {
        copyShoppingList();
      } else {
        state.showShopping = d.shop === 'open';
        render();
        if (state.showShopping) window.scrollTo(0, 0);
      }
    } else if (d.edit) {
      openItemForm(d.edit === 'new' ? null : state.items.find(function (i) { return i.id === Number(d.edit); }));
    } else if (d.paid) {
      act(d.paid, function () { return sw.db.rpc('mark_order_paid', { p_ref: d.paid }); }, 'Order ' + d.paid + ' marked as paid.');
    } else if (d.cancel) {
      if (!window.confirm('Cancel order ' + d.cancel + '? Its items go back into stock.')) return;
      act(d.cancel, function () { return sw.db.rpc('cancel_order', { p_ref: d.cancel, p_note: null }); }, 'Order ' + d.cancel + ' cancelled and stock put back.');
    } else if (d.save || d.refill) {
      const id = Number(d.save || d.refill);
      const item = state.items.find(function (i) { return i.id === id; });
      if (!item) return;
      const value = d.refill ? item.par_level : Number(document.getElementById('count-' + id).value);
      if (!Number.isInteger(value) || value < 0) {
        state.error = 'Enter a whole number of 0 or more.';
        render();
        return;
      }
      act('item-' + id, function () {
        return sw.db.rpc('set_stock', { p_item_id: id, p_new_stock: value, p_note: d.refill ? 'Refill to target' : 'Stock count' });
      }, item.name + ': stock set to ' + value + '.');
    }
  });

  // Copy the shopping list as plain text (for a note or a chat)
  async function copyShoppingList() {
    const list = shoppingList();
    const total = list.reduce(function (s, l) { return s + l.need; }, 0);
    const day = new Date().toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
    const lines = ['Stillwood Mini Pantry – shopping list (' + day + ')'];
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

  // Order search: update only the order list so the search box keeps focus
  app.addEventListener('input', function (e) {
    if (e.target.id !== 'orderSearch') return;
    state.search = e.target.value;
    document.getElementById('orderList').innerHTML = renderOrderList();
    const tabs = app.querySelector('.tabs');
    if (tabs) tabs.classList.toggle('muted', Boolean(state.search.trim()));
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
