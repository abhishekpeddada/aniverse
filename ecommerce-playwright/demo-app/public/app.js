// ShopVerse single page frontend. Plain JavaScript, hash based routing.
'use strict';

const app = document.getElementById('app');
const store = { user: null, categories: [] };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const stars = (r) => `${'★'.repeat(Math.round(r))}${'☆'.repeat(5 - Math.round(r))}`;

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.fields = data.fields || {};
    throw err;
  }
  return data;
}

let toastTimer;
function toast(message, type = 'info') {
  const el = document.querySelector('[data-testid="toast"]');
  el.textContent = message;
  el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.dataset.type = type;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3000);
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path, params: new URLSearchParams(query) };
}
// Mark the page busy *synchronously* so nothing reads stale content between
// the hash change and the router finishing the new render.
function navigate(to) {
  app.setAttribute('aria-busy', 'true');
  if (location.hash === `#${to}`) router();
  else location.hash = to;
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function showErrors(form, fields = {}, message) {
  form.querySelectorAll('[data-error-for]').forEach((el) => {
    const msg = fields[el.dataset.errorFor];
    el.textContent = msg || '';
    el.hidden = !msg;
    const input = form.querySelector(`[name="${el.dataset.errorFor}"]`);
    if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  });
  const banner = form.querySelector('[data-testid="form-error"]');
  if (banner) {
    banner.textContent = message || '';
    banner.hidden = !message;
  }
}

function field(name, label, { type = 'text', value = '', attrs = '' } = {}) {
  return `
    <div class="field">
      <label for="${name}">${label}</label>
      <input id="${name}" name="${name}" type="${type}" value="${esc(value)}" data-testid="${name}-input" ${attrs} />
      <div class="field-error" data-error-for="${name}" data-testid="${name}-error" hidden></div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Header state
// ---------------------------------------------------------------------------
async function refreshUser() {
  try {
    store.user = (await api('/api/auth/me')).user;
  } catch {
    store.user = null;
  }
  document.querySelector('[data-testid="nav-guest"]').hidden = !!store.user;
  document.querySelector('[data-testid="nav-user"]').hidden = !store.user;
  document.querySelector('[data-testid="nav-username"]').textContent = store.user ? store.user.firstName : '';
}

async function refreshCartCount(summary) {
  const cart = summary || (await api('/api/cart'));
  document.querySelector('[data-testid="cart-count"]').textContent = String(cart.itemCount);
  return cart;
}

document.querySelector('[data-testid="search-form"]').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = e.target.q.value.trim();
  navigate(`/products${q ? `?q=${encodeURIComponent(q)}` : ''}`);
});

document.querySelector('[data-testid="nav-logout"]').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  await refreshUser();
  await refreshCartCount();
  toast('You have been logged out');
  navigate('/login');
});

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
async function renderProducts(params) {
  if (!store.categories.length) store.categories = await api('/api/categories');
  const filters = {
    q: params.get('q') || '',
    category: params.get('category') || '',
    minPrice: params.get('minPrice') || '',
    maxPrice: params.get('maxPrice') || '',
    minRating: params.get('minRating') || '',
    inStock: params.get('inStock') || '',
    sort: params.get('sort') || 'relevance',
  };
  document.querySelector('[data-testid="search-input"]').value = filters.q;
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== '' && v !== 'relevance'));
  const { total, products } = await api(`/api/products?${qs}`);

  app.innerHTML = `
    <div class="shop">
      <aside class="card filters" data-testid="filters">
        <h3>Filters</h3>
        <form data-testid="filter-form">
          <div class="field">
            <label for="category">Category</label>
            <select id="category" name="category" data-testid="filter-category">
              <option value="">All categories</option>
              ${store.categories.map((c) => `<option value="${c.id}" ${c.id === filters.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="row">
            <div class="field"><label for="minPrice">Min $</label><input id="minPrice" name="minPrice" type="number" min="0" value="${esc(filters.minPrice)}" data-testid="filter-min-price" /></div>
            <div class="field"><label for="maxPrice">Max $</label><input id="maxPrice" name="maxPrice" type="number" min="0" value="${esc(filters.maxPrice)}" data-testid="filter-max-price" /></div>
          </div>
          <div class="field">
            <label for="minRating">Minimum rating</label>
            <select id="minRating" name="minRating" data-testid="filter-rating">
              <option value="">Any rating</option>
              ${[4.5, 4, 3.5].map((r) => `<option value="${r}" ${String(r) === filters.minRating ? 'selected' : ''}>${r}+ stars</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label><input type="checkbox" name="inStock" value="true" data-testid="filter-in-stock" ${filters.inStock === 'true' ? 'checked' : ''}/> In stock only</label>
          </div>
          <button type="submit" data-testid="apply-filters">Apply filters</button>
          <button type="button" class="secondary" data-testid="clear-filters">Clear</button>
        </form>
      </aside>
      <section>
        <div class="toolbar">
          <div data-testid="results-count">${total} result${total === 1 ? '' : 's'}${filters.q ? ` for "${esc(filters.q)}"` : ''}</div>
          <div>
            <label for="sort" style="display:inline">Sort by </label>
            <select id="sort" data-testid="sort-select" style="width:auto">
              ${[
                ['relevance', 'Relevance'],
                ['price-asc', 'Price: Low to High'],
                ['price-desc', 'Price: High to Low'],
                ['rating', 'Customer Rating'],
                ['name-asc', 'Name: A to Z'],
              ]
                .map(([v, l]) => `<option value="${v}" ${v === filters.sort ? 'selected' : ''}>${l}</option>`)
                .join('')}
            </select>
          </div>
        </div>
        ${
          products.length
            ? `<div class="grid" data-testid="product-grid">${products.map(productCard).join('')}</div>`
            : `<div class="card" data-testid="no-results"><h3>No products found</h3><p class="muted">Try a different search term or clear your filters.</p></div>`
        }
      </section>
    </div>`;

  const update = (changes) => {
    const next = { ...filters, ...changes };
    const nextQs = new URLSearchParams(Object.entries(next).filter(([, v]) => v !== '' && v !== 'relevance'));
    navigate(`/products${nextQs.toString() ? `?${nextQs}` : ''}`);
  };
  app.querySelector('[data-testid="filter-form"]').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = formValues(e.target);
    update({ category: v.category || '', minPrice: v.minPrice || '', maxPrice: v.maxPrice || '', minRating: v.minRating || '', inStock: v.inStock || '' });
  });
  app.querySelector('[data-testid="clear-filters"]').addEventListener('click', () => update({ category: '', minPrice: '', maxPrice: '', minRating: '', inStock: '', sort: 'relevance' }));
  app.querySelector('[data-testid="sort-select"]').addEventListener('change', (e) => update({ sort: e.target.value }));
  bindAddToCart(app);
}

function productCard(p) {
  return `
    <article class="card product-card" data-testid="product-card" data-product-id="${p.id}">
      <a href="#/product/${p.id}" data-testid="product-name">${esc(p.name)}</a>
      <div class="muted" data-testid="product-category">${esc(p.category)}</div>
      <div class="price" data-testid="product-price">${money(p.price)}</div>
      <div class="muted" data-testid="product-rating" data-rating="${p.rating}">${stars(p.rating)} ${p.rating}</div>
      ${
        p.stock > 0
          ? `<button type="button" data-testid="add-to-cart" data-product-id="${p.id}">Add to cart</button>`
          : `<div class="oos" data-testid="out-of-stock">Out of stock</div>`
      }
    </article>`;
}

function bindAddToCart(root) {
  root.querySelectorAll('[data-testid="add-to-cart"]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const qtyInput = root.querySelector('[data-testid="quantity-input"]');
      const quantity = qtyInput ? Number(qtyInput.value) : 1;
      btn.disabled = true;
      try {
        const cart = await api('/api/cart/items', { method: 'POST', body: { productId: Number(btn.dataset.productId), quantity } });
        await refreshCartCount(cart);
        toast('Added to cart', 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    })
  );
}

async function renderProductDetail(id) {
  let p;
  try {
    p = await api(`/api/products/${encodeURIComponent(id)}`);
  } catch {
    return renderNotFound('Product not found');
  }
  app.innerHTML = `
    <article class="card" data-testid="product-detail" data-product-id="${p.id}">
      <a href="#/products" data-testid="back-to-products">&larr; Back to products</a>
      <h1 data-testid="product-title">${esc(p.name)}</h1>
      <div class="price" data-testid="product-price">${money(p.price)}</div>
      <div class="muted" data-testid="product-rating">${stars(p.rating)} ${p.rating}</div>
      <p data-testid="product-description">${esc(p.description)}</p>
      ${
        p.stock > 0
          ? `<p class="in-stock" data-testid="stock-status">In stock (${p.stock} available)</p>
             <div class="row" style="max-width:320px;align-items:end">
               <div class="field"><label for="quantity">Quantity</label><input id="quantity" type="number" min="1" max="${p.stock}" value="1" data-testid="quantity-input" /></div>
               <button type="button" data-testid="add-to-cart" data-product-id="${p.id}">Add to cart</button>
             </div>`
          : `<p class="oos" data-testid="stock-status">Out of stock</p>`
      }
    </article>`;
  bindAddToCart(app);
}

async function renderCart() {
  const cart = await refreshCartCount();
  if (!cart.items.length) {
    app.innerHTML = `
      <div class="card" data-testid="empty-cart">
        <h2>Your cart is empty</h2>
        <a href="#/products" data-testid="continue-shopping">Continue shopping</a>
      </div>`;
    return;
  }
  app.innerHTML = `
    <h1>Shopping cart</h1>
    <div class="cart-layout">
      <section class="card" data-testid="cart-items">
        ${cart.items
          .map(
            (i) => `
          <div class="cart-item" data-testid="cart-item" data-product-id="${i.productId}">
            <div>
              <a href="#/product/${i.productId}" data-testid="cart-item-name">${esc(i.name)}</a>
              <div class="muted" data-testid="cart-item-price">${money(i.price)} each</div>
            </div>
            <div class="qty">
              <button type="button" class="secondary" data-testid="decrease-qty" aria-label="Decrease quantity">−</button>
              <input type="number" min="1" max="${i.stock}" value="${i.quantity}" aria-label="Quantity" data-testid="cart-item-qty" />
              <button type="button" class="secondary" data-testid="increase-qty" aria-label="Increase quantity">+</button>
            </div>
            <div data-testid="cart-item-total">${money(i.lineTotal)}</div>
            <button type="button" class="link" data-testid="remove-item">Remove</button>
          </div>`
          )
          .join('')}
        <button type="button" class="secondary" data-testid="clear-cart" style="margin-top:12px">Clear cart</button>
      </section>
      <aside class="card" data-testid="cart-summary">
        <h3>Order summary</h3>
        ${summaryRows(cart)}
        <form data-testid="coupon-form" style="margin-top:12px">
          ${
            cart.coupon
              ? `<div class="form-success" data-testid="applied-coupon">Coupon <strong>${esc(cart.coupon.code)}</strong> applied – ${esc(cart.coupon.description)}
                 <button type="button" class="link" data-testid="remove-coupon">Remove</button></div>`
              : `<label for="coupon">Coupon code</label>
                 <div class="row"><input id="coupon" name="code" data-testid="coupon-input" /><button type="submit" data-testid="apply-coupon">Apply</button></div>`
          }
          <div class="field-error" data-testid="coupon-error" hidden></div>
        </form>
        <button type="button" data-testid="checkout-button" style="width:100%;margin-top:12px">Proceed to checkout</button>
      </aside>
    </div>`;

  // Marks the page busy while a cart change is saved and re-rendered so tests
  // (and screen readers) know when the cart is up to date.
  const mutate = async (fn) => {
    app.setAttribute('aria-busy', 'true');
    try {
      await fn();
    } catch (err) {
      toast(err.message, 'error');
    }
    await renderCart();
    app.setAttribute('aria-busy', 'false');
  };
  const setQty = (productId, quantity) =>
    mutate(() => api(`/api/cart/items/${productId}`, { method: 'PATCH', body: { quantity } }));
  app.querySelectorAll('[data-testid="cart-item"]').forEach((row) => {
    const id = row.dataset.productId;
    const input = row.querySelector('[data-testid="cart-item-qty"]');
    row.querySelector('[data-testid="increase-qty"]').addEventListener('click', () => setQty(id, Number(input.value) + 1));
    row.querySelector('[data-testid="decrease-qty"]').addEventListener('click', () => setQty(id, Number(input.value) - 1));
    input.addEventListener('change', () => setQty(id, Number(input.value)));
    row.querySelector('[data-testid="remove-item"]').addEventListener('click', () =>
      mutate(async () => {
        await api(`/api/cart/items/${id}`, { method: 'DELETE' });
        toast('Item removed from cart');
      })
    );
  });
  app.querySelector('[data-testid="clear-cart"]').addEventListener('click', () => mutate(() => api('/api/cart', { method: 'DELETE' })));
  const couponForm = app.querySelector('[data-testid="coupon-form"]');
  couponForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    app.setAttribute('aria-busy', 'true');
    try {
      await api('/api/cart/coupon', { method: 'POST', body: { code: couponForm.code.value } });
      toast('Coupon applied', 'success');
      await renderCart();
    } catch (err) {
      const el = couponForm.querySelector('[data-testid="coupon-error"]');
      el.textContent = err.message;
      el.hidden = false;
    } finally {
      app.setAttribute('aria-busy', 'false');
    }
  });
  const removeCoupon = app.querySelector('[data-testid="remove-coupon"]');
  if (removeCoupon) removeCoupon.addEventListener('click', () => mutate(() => api('/api/cart/coupon', { method: 'DELETE' })));
  app.querySelector('[data-testid="checkout-button"]').addEventListener('click', () => navigate('/checkout'));
}

function summaryRows(cart) {
  return `
    <div class="summary-row"><span>Items (${cart.itemCount})</span><span data-testid="summary-subtotal">${money(cart.subtotal)}</span></div>
    ${cart.discount ? `<div class="summary-row"><span>Discount</span><span data-testid="summary-discount">-${money(cart.discount)}</span></div>` : ''}
    <div class="summary-row"><span>Shipping</span><span data-testid="summary-shipping">${cart.shipping ? money(cart.shipping) : 'FREE'}</span></div>
    <div class="summary-row"><span>Tax</span><span data-testid="summary-tax">${money(cart.tax)}</span></div>
    <div class="summary-row total"><span>Total</span><span data-testid="summary-total">${money(cart.total)}</span></div>`;
}

function requireLogin(path) {
  if (store.user) return true;
  navigate(`/login?returnUrl=${encodeURIComponent(path)}`);
  return false;
}

async function renderCheckout() {
  if (!requireLogin('/checkout')) return;
  let shippingMethod = 'standard';
  const cart = await api('/api/cart');
  if (!cart.items.length) {
    app.innerHTML = `<div class="card" data-testid="empty-cart"><h2>Your cart is empty</h2><a href="#/products" data-testid="continue-shopping">Continue shopping</a></div>`;
    return;
  }
  const addresses = await api('/api/account/addresses');
  const name = `${store.user.firstName} ${store.user.lastName}`;
  app.innerHTML = `
    <h1>Checkout</h1>
    <div class="cart-layout">
      <form class="card" data-testid="checkout-form" novalidate>
        <div class="form-error" data-testid="form-error" hidden></div>
        <h3>Shipping address</h3>
        ${
          addresses.length
            ? `<div class="field"><label for="savedAddress">Use a saved address</label>
               <select id="savedAddress" data-testid="saved-address-select"><option value="">-- Enter a new address --</option>
               ${addresses.map((a) => `<option value="${a.id}">${esc(a.fullName)}, ${esc(a.line1)}, ${esc(a.city)}</option>`).join('')}</select></div>`
            : ''
        }
        ${field('fullName', 'Full name', { value: name })}
        ${field('line1', 'Street address')}
        <div class="row">${field('city', 'City')}${field('state', 'State')}${field('zip', 'ZIP code')}</div>
        ${field('phone', 'Phone', { type: 'tel', value: store.user.phone })}
        <h3>Shipping method</h3>
        <label><input type="radio" name="shippingMethod" value="standard" checked data-testid="shipping-standard" /> Standard (3-5 days) – $5.99, free over $50</label>
        <label><input type="radio" name="shippingMethod" value="express" data-testid="shipping-express" /> Express (1-2 days) – $14.99</label>
        <h3>Payment</h3>
        ${field('nameOnCard', 'Name on card', { value: name })}
        ${field('cardNumber', 'Card number', { attrs: 'inputmode="numeric" autocomplete="cc-number" placeholder="1234 5678 9012 3456"' })}
        <div class="row">${field('expiry', 'Expiry (MM/YY)', { attrs: 'placeholder="MM/YY"' })}${field('cvv', 'CVV', { type: 'password', attrs: 'inputmode="numeric" maxlength="4"' })}</div>
        <button type="submit" data-testid="place-order" style="width:100%">Place order</button>
      </form>
      <aside class="card" data-testid="checkout-summary">
        <h3>Order summary</h3>
        <ul data-testid="checkout-items">${cart.items.map((i) => `<li data-testid="checkout-item">${esc(i.name)} × ${i.quantity}</li>`).join('')}</ul>
        <div data-testid="checkout-totals">${summaryRows(cart)}</div>
      </aside>
    </div>`;

  const form = app.querySelector('[data-testid="checkout-form"]');
  const saved = app.querySelector('[data-testid="saved-address-select"]');
  if (saved)
    saved.addEventListener('change', () => {
      const a = addresses.find((x) => x.id === saved.value);
      if (!a) return;
      for (const k of ['fullName', 'line1', 'city', 'state', 'zip', 'phone']) form[k].value = a[k];
    });
  form.querySelectorAll('[name="shippingMethod"]').forEach((r) =>
    r.addEventListener('change', async () => {
      shippingMethod = r.value;
      const updated = await api(`/api/cart?shippingMethod=${shippingMethod}`);
      app.querySelector('[data-testid="checkout-totals"]').innerHTML = summaryRows(updated);
    })
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(form);
    const clientErrors = validateCheckout(v);
    if (Object.keys(clientErrors).length) return showErrors(form, clientErrors, 'Please correct the highlighted fields');
    showErrors(form, {});
    const button = form.querySelector('[data-testid="place-order"]');
    button.disabled = true;
    button.textContent = 'Placing order…';
    try {
      const order = await api('/api/orders', {
        method: 'POST',
        body: {
          shippingMethod: v.shippingMethod,
          shippingAddress: { fullName: v.fullName, line1: v.line1, city: v.city, state: v.state, zip: v.zip, phone: v.phone },
          payment: { nameOnCard: v.nameOnCard, cardNumber: v.cardNumber, expiry: v.expiry, cvv: v.cvv },
        },
      });
      await refreshCartCount();
      navigate(`/orders/${order.id}?confirmation=1`);
    } catch (err) {
      showErrors(form, err.fields, err.message);
      button.disabled = false;
      button.textContent = 'Place order';
    }
  });
}

function validateCheckout(v) {
  const e = {};
  if (!v.fullName.trim()) e.fullName = 'Full name is required';
  if (!v.line1.trim()) e.line1 = 'Address is required';
  if (!v.city.trim()) e.city = 'City is required';
  if (!v.state.trim()) e.state = 'State is required';
  if (!/^\d{5}$/.test(v.zip)) e.zip = 'ZIP code must be 5 digits';
  if (!/^\d{10}$/.test(v.phone.replace(/\D/g, ''))) e.phone = 'Phone number must be 10 digits';
  if (!v.nameOnCard.trim()) e.nameOnCard = 'Name on card is required';
  if (!/^\d{16}$/.test(v.cardNumber.replace(/\s/g, ''))) e.cardNumber = 'Enter a valid 16 digit card number';
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(v.expiry)) e.expiry = 'Enter a valid future expiry date (MM/YY)';
  if (!/^\d{3}$/.test(v.cvv)) e.cvv = 'CVV must be 3 digits';
  return e;
}

async function renderOrder(id, params) {
  if (!requireLogin(`/orders/${id}`)) return;
  let order;
  try {
    order = await api(`/api/orders/${encodeURIComponent(id)}`);
  } catch {
    return renderNotFound('Order not found');
  }
  const a = order.shippingAddress;
  app.innerHTML = `
    <div class="card" data-testid="order-detail" data-order-id="${order.id}">
      ${params.get('confirmation') ? `<h1 data-testid="order-confirmation">Thank you for your order!</h1>` : `<h1>Order details</h1>`}
      <p>Order number: <strong data-testid="order-number">${order.id}</strong></p>
      <p>Status: <strong data-testid="order-status">${order.status}</strong></p>
      <p class="muted">Paid with card ending in <span data-testid="order-card-last4">${order.paymentLast4}</span> · ${order.shippingMethod} shipping</p>
      <p class="muted" data-testid="order-address">${esc(a.fullName)}, ${esc(a.line1)}, ${esc(a.city)}, ${esc(a.state)} ${esc(a.zip)}</p>
      <table data-testid="order-items">
        <tr><th>Item</th><th>Qty</th><th>Total</th></tr>
        ${order.items.map((i) => `<tr data-testid="order-item"><td>${esc(i.name)}</td><td>${i.quantity}</td><td>${money(i.lineTotal)}</td></tr>`).join('')}
      </table>
      <div style="max-width:320px;margin-left:auto">${summaryRows(order)}</div>
      <a href="#/account?tab=orders" data-testid="view-orders">View all orders</a> · <a href="#/products" data-testid="continue-shopping">Continue shopping</a>
    </div>`;
}

function renderLogin(params) {
  const returnUrl = params.get('returnUrl') || '/';
  app.innerHTML = `
    <div class="card narrow">
      <h1>Log in</h1>
      ${params.get('returnUrl') ? `<p class="muted" data-testid="login-required">Please log in to continue.</p>` : ''}
      <form data-testid="login-form" novalidate>
        <div class="form-error" data-testid="form-error" hidden></div>
        ${field('email', 'Email', { type: 'email', attrs: 'autocomplete="username"' })}
        ${field('password', 'Password', { type: 'password', attrs: 'autocomplete="current-password"' })}
        <button type="submit" data-testid="login-submit" style="width:100%">Log in</button>
      </form>
      <p class="muted">New to ShopVerse? <a href="#/register" data-testid="go-to-register">Create an account</a></p>
    </div>`;
  const form = app.querySelector('[data-testid="login-form"]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(form);
    const errors = {};
    if (!v.email.trim()) errors.email = 'Email is required';
    if (!v.password) errors.password = 'Password is required';
    if (Object.keys(errors).length) return showErrors(form, errors);
    try {
      await api('/api/auth/login', { method: 'POST', body: v });
      await refreshUser();
      await refreshCartCount();
      toast(`Welcome back, ${store.user.firstName}!`, 'success');
      navigate(returnUrl);
    } catch (err) {
      showErrors(form, {}, err.message);
    }
  });
}

function renderRegister() {
  app.innerHTML = `
    <div class="card narrow">
      <h1>Create account</h1>
      <form data-testid="register-form" novalidate>
        <div class="form-error" data-testid="form-error" hidden></div>
        <div class="row">${field('firstName', 'First name')}${field('lastName', 'Last name')}</div>
        ${field('email', 'Email', { type: 'email' })}
        ${field('password', 'Password', { type: 'password', attrs: 'autocomplete="new-password"' })}
        ${field('confirmPassword', 'Confirm password', { type: 'password', attrs: 'autocomplete="new-password"' })}
        <div class="field">
          <label><input type="checkbox" name="terms" value="yes" data-testid="terms-checkbox" /> I agree to the Terms &amp; Conditions</label>
          <div class="field-error" data-error-for="terms" data-testid="terms-error" hidden></div>
        </div>
        <button type="submit" data-testid="register-submit" style="width:100%">Create account</button>
      </form>
      <p class="muted">Already have an account? <a href="#/login" data-testid="go-to-login">Log in</a></p>
    </div>`;
  const form = app.querySelector('[data-testid="register-form"]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(form);
    const errors = {};
    if (!v.firstName.trim()) errors.firstName = 'First name is required';
    if (!v.lastName.trim()) errors.lastName = 'Last name is required';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) errors.email = 'Enter a valid email address';
    if (v.password.length < 8) errors.password = 'Password must be at least 8 characters';
    else if (!/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) errors.password = 'Password must contain at least one letter and one number';
    if (v.confirmPassword !== v.password) errors.confirmPassword = 'Passwords do not match';
    if (!v.terms) errors.terms = 'You must accept the Terms & Conditions';
    if (Object.keys(errors).length) return showErrors(form, errors);
    try {
      await api('/api/auth/register', { method: 'POST', body: { firstName: v.firstName, lastName: v.lastName, email: v.email, password: v.password } });
      await refreshUser();
      await refreshCartCount();
      toast('Account created successfully', 'success');
      navigate('/account');
    } catch (err) {
      showErrors(form, err.fields, err.message);
    }
  });
}

async function renderAccount(params) {
  if (!requireLogin('/account')) return;
  const tab = params.get('tab') || 'profile';
  const tabs = [
    ['profile', 'Profile'],
    ['password', 'Change password'],
    ['addresses', 'Addresses'],
    ['orders', 'Order history'],
  ];
  app.innerHTML = `
    <h1 data-testid="account-heading">My account</h1>
    <div class="tabs" role="tablist">
      ${tabs.map(([id, label]) => `<button type="button" role="tab" aria-selected="${id === tab}" data-testid="tab-${id}" data-tab="${id}">${label}</button>`).join('')}
    </div>
    <section class="card" data-testid="account-panel"></section>`;
  app.querySelectorAll('[role="tab"]').forEach((b) => b.addEventListener('click', () => navigate(`/account?tab=${b.dataset.tab}`)));
  const panel = app.querySelector('[data-testid="account-panel"]');
  const renderers = { profile: profileTab, password: passwordTab, addresses: addressesTab, orders: ordersTab };
  await (renderers[tab] || profileTab)(panel);
}

function profileTab(panel) {
  const u = store.user;
  panel.innerHTML = `
    <form data-testid="profile-form" novalidate>
      <div class="form-error" data-testid="form-error" hidden></div>
      <div class="form-success" data-testid="form-success" hidden></div>
      <div class="row">${field('firstName', 'First name', { value: u.firstName })}${field('lastName', 'Last name', { value: u.lastName })}</div>
      <div class="field"><label for="email">Email</label><input id="email" value="${esc(u.email)}" disabled data-testid="email-input" /></div>
      ${field('phone', 'Phone', { type: 'tel', value: u.phone })}
      <button type="submit" data-testid="save-profile">Save changes</button>
    </form>`;
  const form = panel.querySelector('form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const success = form.querySelector('[data-testid="form-success"]');
    success.hidden = true;
    try {
      await api('/api/account/profile', { method: 'PATCH', body: formValues(form) });
      await refreshUser();
      showErrors(form, {});
      success.textContent = 'Profile updated successfully';
      success.hidden = false;
    } catch (err) {
      showErrors(form, err.fields, err.message);
    }
  });
}

function passwordTab(panel) {
  panel.innerHTML = `
    <form data-testid="password-form" novalidate>
      <div class="form-error" data-testid="form-error" hidden></div>
      <div class="form-success" data-testid="form-success" hidden></div>
      ${field('currentPassword', 'Current password', { type: 'password' })}
      ${field('newPassword', 'New password', { type: 'password' })}
      ${field('confirmNewPassword', 'Confirm new password', { type: 'password' })}
      <button type="submit" data-testid="change-password">Update password</button>
    </form>`;
  const form = panel.querySelector('form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(form);
    const success = form.querySelector('[data-testid="form-success"]');
    success.hidden = true;
    if (v.newPassword !== v.confirmNewPassword) return showErrors(form, { confirmNewPassword: 'Passwords do not match' });
    try {
      await api('/api/account/password', { method: 'POST', body: { currentPassword: v.currentPassword, newPassword: v.newPassword } });
      showErrors(form, {});
      form.reset();
      success.textContent = 'Password updated successfully';
      success.hidden = false;
    } catch (err) {
      showErrors(form, err.fields, err.message);
    }
  });
}

async function addressesTab(panel) {
  const addresses = await api('/api/account/addresses');
  panel.innerHTML = `
    <h3>Saved addresses</h3>
    ${
      addresses.length
        ? `<ul data-testid="address-list">${addresses
            .map(
              (a) => `<li data-testid="address-item" data-address-id="${a.id}">${esc(a.fullName)}, ${esc(a.line1)}, ${esc(a.city)}, ${esc(a.state)} ${esc(a.zip)}
              <button type="button" class="link" data-testid="delete-address">Delete</button></li>`
            )
            .join('')}</ul>`
        : `<p class="muted" data-testid="no-addresses">You have no saved addresses.</p>`
    }
    <h3>Add a new address</h3>
    <form data-testid="address-form" novalidate>
      <div class="form-error" data-testid="form-error" hidden></div>
      ${field('fullName', 'Full name')}
      ${field('line1', 'Street address')}
      <div class="row">${field('city', 'City')}${field('state', 'State')}${field('zip', 'ZIP code')}</div>
      ${field('phone', 'Phone', { type: 'tel' })}
      <button type="submit" data-testid="save-address">Save address</button>
    </form>`;
  panel.querySelectorAll('[data-testid="delete-address"]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api(`/api/account/addresses/${b.closest('li').dataset.addressId}`, { method: 'DELETE' });
      toast('Address deleted');
      addressesTab(panel);
    })
  );
  const form = panel.querySelector('[data-testid="address-form"]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/account/addresses', { method: 'POST', body: formValues(form) });
      toast('Address saved', 'success');
      addressesTab(panel);
    } catch (err) {
      showErrors(form, err.fields, err.message);
    }
  });
}

async function ordersTab(panel) {
  const orders = await api('/api/orders');
  if (!orders.length) {
    panel.innerHTML = `<p data-testid="no-orders">You have not placed any orders yet.</p><a href="#/products">Start shopping</a>`;
    return;
  }
  panel.innerHTML = `
    <table data-testid="orders-table">
      <tr><th>Order #</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th><th></th></tr>
      ${orders
        .map(
          (o) => `
        <tr data-testid="order-row" data-order-id="${o.id}">
          <td><a href="#/orders/${o.id}" data-testid="order-link">${o.id}</a></td>
          <td>${new Date(o.createdAt).toLocaleDateString()}</td>
          <td>${o.itemCount}</td>
          <td data-testid="order-total">${money(o.total)}</td>
          <td data-testid="order-status">${o.status}</td>
          <td>${o.status === 'Placed' ? `<button type="button" class="danger" data-testid="cancel-order">Cancel</button>` : ''}</td>
        </tr>`
        )
        .join('')}
    </table>`;
  panel.querySelectorAll('[data-testid="cancel-order"]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Are you sure you want to cancel this order?')) return;
      try {
        await api(`/api/orders/${b.closest('tr').dataset.orderId}/cancel`, { method: 'POST' });
        toast('Order cancelled');
      } catch (err) {
        toast(err.message, 'error');
      }
      ordersTab(panel);
    })
  );
}

function renderNotFound(message = 'Page not found') {
  app.innerHTML = `<div class="card" data-testid="not-found"><h1>${esc(message)}</h1><a href="#/products">Go to the shop</a></div>`;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
async function router() {
  const { path, params } = parseHash();
  app.dataset.route = path;
  app.setAttribute('aria-busy', 'true');
  try {
    if (path === '/' || path === '/products') await renderProducts(params);
    else if (path.startsWith('/product/')) await renderProductDetail(path.split('/')[2]);
    else if (path === '/cart') await renderCart();
    else if (path === '/checkout') await renderCheckout();
    else if (path.startsWith('/orders/')) await renderOrder(path.split('/')[2], params);
    else if (path === '/login') renderLogin(params);
    else if (path === '/register') renderRegister();
    else if (path === '/account') await renderAccount(params);
    else renderNotFound();
  } catch (err) {
    app.innerHTML = `<div class="card form-error" data-testid="page-error">${esc(err.message)}</div>`;
  } finally {
    app.setAttribute('aria-busy', 'false');
  }
}

window.addEventListener('hashchange', router);
(async () => {
  await refreshUser();
  await refreshCartCount();
  await router();
})();
