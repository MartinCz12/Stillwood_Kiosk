// Stillwood Mini Pantry – owner screen.
// Hidden page, Supabase email + password login, owner account only (is_admin()).
(function () {
  const sw = window.sw;
  const app = document.getElementById('app');
  const signOutBtn = document.getElementById('signOut');

  const state = {
    items: [],
    orders: [],
    filter: 'pending',   // 'pending' | 'paid' | 'cancelled' | 'all'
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
      if (!state.busy && !typing) refresh();
    }, 60000);
  }

  signOutBtn.addEventListener('click', async function () {
    clearInterval(refreshTimer);
    await sw.db.auth.signOut();
    renderLogin('');
  });

  // ---------- Data ----------
  async function refresh() {
    const r = await Promise.all([
      sw.db.from('items')
        .select('id, name, unit_label, price, stock, par_level, price_verified, is_active, sort_order, categories(name, sort_order)')
        .order('category_id')
        .order('sort_order'),
      sw.db.from('orders')
        .select('id, ref, guest_name, total, status, created_at, paid_at, order_items(item_name, qty, unit_price)')
        .order('created_at', { ascending: false })
        .limit(100)
    ]);
    if (r[0].error || r[1].error) {
      state.error = 'Could not load the latest data. Check the internet and try again.';
      render();
      return;
    }
    state.error = '';
    state.items = r[0].data.map(function (i) { return Object.assign({}, i, { price: Number(i.price) }); });
    state.orders = r[1].data.map(function (o) { return Object.assign({}, o, { total: Number(o.total) }); });
    render();
  }

  // ---------- Screen ----------
  function renderOrder(o) {
    const lines = (o.order_items || []).map(function (l) { return l.qty + '× ' + sw.esc(l.item_name); }).join(', ');
    const badge = o.status === 'paid'
      ? '<span class="flag ok"><i class="fa-solid fa-check"></i>Paid</span>'
      : o.status === 'cancelled'
        ? '<span class="flag">Cancelled</span>'
        : '<span class="flag low">Waiting for proof in Airbnb chat</span>';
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
      <td>${sw.esc(i.name)} <span class="mut">${sw.esc(i.unit_label)}</span><br>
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

  function render() {
    const weekAgo = Date.now() - 7 * 86400000;
    const paidWeek = state.orders.filter(function (o) { return o.status === 'paid' && o.paid_at && new Date(o.paid_at).getTime() >= weekAgo; });
    const pending = state.orders.filter(function (o) { return o.status === 'pending'; });
    const active = state.items.filter(function (i) { return i.is_active; });
    const low = active.filter(isLow);
    const shelf = active.reduce(function (s, i) { return s + i.stock * i.price; }, 0);
    const sorted = active.slice().sort(function (a, b) { return a.stock / a.par_level - b.stock / b.par_level; });
    const shown = state.orders.filter(function (o) { return state.filter === 'all' || o.status === state.filter; });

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
        <div class="cols">
          <section class="panel">
            <div class="panel-head"><h2>Inventory</h2><span class="mut">Most urgent first · full bar = target stock</span></div>
            <div class="scroll"><table>
              <thead><tr><th>Item</th><th class="hide-s">Price</th><th>Stock</th><th class="hide-s">Level</th><th></th></tr></thead>
              <tbody>${sorted.map(renderRow).join('')}</tbody>
            </table></div>
          </section>
          <section class="panel">
            <div class="panel-head">
              <h2>Orders</h2>
              <div class="tabs">${Object.keys(FILTER_LABELS).map(function (f) {
                return `<button class="tab ${state.filter === f ? 'on' : ''}" data-filter="${f}">${FILTER_LABELS[f]}</button>`;
              }).join('')}</div>
            </div>
            ${shown.length ? shown.map(renderOrder).join('') : '<p class="empty">No orders here.</p>'}
          </section>
        </div>
      </div>`;
  }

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
    const el = e.target.closest('[data-filter], [data-paid], [data-cancel], [data-save], [data-refill]');
    if (!el || el.disabled || state.busy) return;
    const d = el.dataset;

    if (d.filter) {
      state.filter = d.filter;
      render();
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
