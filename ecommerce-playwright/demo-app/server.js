// ShopVerse - a small, self-contained demo e-commerce application used as the
// system under test for the Playwright framework. State is kept in memory and
// resets whenever the server restarts.
'use strict';

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const seed = require('./data/products');

const PORT = Number(process.env.PORT || 3000);
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const TAX_RATE = 0.08;
const FREE_SHIPPING_THRESHOLD = 5000; // cents, applied after discount
const SHIPPING_RATES = { standard: 599, express: 1499 };
const COUPONS = {
  SAVE10: { code: 'SAVE10', type: 'percent', value: 10, description: '10% off your order' },
  FLAT20: { code: 'FLAT20', type: 'fixed', value: 2000, minSubtotal: 10000, description: '$20 off orders over $100' },
  FREESHIP: { code: 'FREESHIP', type: 'shipping', value: 0, description: 'Free standard shipping' },
};
// Card numbers that the fake payment gateway always declines.
const DECLINED_CARDS = new Set(['4000000000000002']);

// ---------------------------------------------------------------------------
// In-memory state
// ---------------------------------------------------------------------------
let state;
function resetState() {
  state = {
    products: seed.products.map((p) => ({ ...p })),
    users: new Map(), // email -> user
    sessions: new Map(), // sid -> { userId, guestCart }
    carts: new Map(), // userId -> cart
    orders: [],
    nextOrderNumber: 100001,
  };
}
resetState();

const emptyCart = () => ({ items: [], coupon: null });
const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 32).toString('hex');
const findUserById = (id) => [...state.users.values()].find((u) => u.id === id);
const publicUser = (u) => ({ id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, phone: u.phone || '' });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password must contain at least one letter and one number';
  return null;
}

function luhnValid(number) {
  let sum = 0;
  let double = false;
  for (let i = number.length - 1; i >= 0; i--) {
    let d = Number(number[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function expiryValid(expiry) {
  const m = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(expiry || '');
  if (!m) return false;
  const month = Number(m[1]);
  const year = 2000 + Number(m[2]);
  const now = new Date();
  return year > now.getFullYear() || (year === now.getFullYear() && month >= now.getMonth() + 1);
}

// ---------------------------------------------------------------------------
// Cart helpers
// ---------------------------------------------------------------------------
function cartFor(session) {
  if (session.userId) {
    if (!state.carts.has(session.userId)) state.carts.set(session.userId, emptyCart());
    return state.carts.get(session.userId);
  }
  if (!session.guestCart) session.guestCart = emptyCart();
  return session.guestCart;
}

function addToCart(cart, product, quantity) {
  const existing = cart.items.find((i) => i.productId === product.id);
  const newQty = (existing ? existing.quantity : 0) + quantity;
  if (newQty > product.stock) {
    const err = new Error(`Only ${product.stock} item(s) of "${product.name}" available`);
    err.status = 409;
    throw err;
  }
  if (existing) existing.quantity = newQty;
  else cart.items.push({ productId: product.id, quantity });
}

function couponDiscount(coupon, subtotal) {
  if (!coupon) return 0;
  if (coupon.type === 'percent') return Math.round((subtotal * coupon.value) / 100);
  if (coupon.type === 'fixed') return Math.min(coupon.value, subtotal);
  return 0;
}

function cartSummary(cart, shippingMethod = 'standard') {
  const items = cart.items
    .map((i) => {
      const p = state.products.find((x) => x.id === i.productId);
      if (!p) return null;
      return { productId: p.id, name: p.name, price: p.price, quantity: i.quantity, lineTotal: p.price * i.quantity, stock: p.stock };
    })
    .filter(Boolean);
  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);
  const coupon = cart.coupon ? COUPONS[cart.coupon] : null;
  const discount = couponDiscount(coupon, subtotal);
  const afterDiscount = subtotal - discount;
  const method = SHIPPING_RATES[shippingMethod] ? shippingMethod : 'standard';
  let shipping = 0;
  if (items.length) {
    if (method === 'express') shipping = SHIPPING_RATES.express;
    else if (afterDiscount >= FREE_SHIPPING_THRESHOLD || (coupon && coupon.type === 'shipping')) shipping = 0;
    else shipping = SHIPPING_RATES.standard;
  }
  const tax = Math.round(afterDiscount * TAX_RATE);
  return {
    items,
    itemCount,
    coupon: coupon ? { code: coupon.code, description: coupon.description } : null,
    shippingMethod: method,
    subtotal,
    discount,
    shipping,
    tax,
    total: afterDiscount + shipping + tax,
  };
}

// ---------------------------------------------------------------------------
// App + middleware
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => {
        const idx = c.indexOf('=');
        return [c.slice(0, idx), decodeURIComponent(c.slice(idx + 1))];
      })
  );
}

// Every visitor gets an anonymous session cookie so guests can keep a cart.
app.use((req, res, next) => {
  const cookies = parseCookies(req.headers.cookie);
  let sid = cookies.sid;
  if (!sid || !state.sessions.has(sid)) {
    sid = crypto.randomUUID();
    state.sessions.set(sid, { userId: null, guestCart: null });
    res.setHeader('Set-Cookie', `sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
  }
  req.sid = sid;
  req.session = state.sessions.get(sid);
  req.user = req.session.userId ? findUserById(req.session.userId) : null;
  next();
});

const requireAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please log in to continue' }));
const asyncSafe = (fn) => (req, res) => {
  try {
    fn(req, res);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------
app.get('/api/categories', (req, res) => res.json(seed.categories));

app.get('/api/products', (req, res) => {
  const { q = '', category = '', minPrice, maxPrice, minRating, inStock, sort = 'relevance' } = req.query;
  const term = String(q).trim().toLowerCase();
  let results = state.products.filter((p) => {
    if (term && !`${p.name} ${p.description}`.toLowerCase().includes(term)) return false;
    if (category && p.category !== category) return false;
    if (minPrice !== undefined && minPrice !== '' && p.price < Number(minPrice) * 100) return false;
    if (maxPrice !== undefined && maxPrice !== '' && p.price > Number(maxPrice) * 100) return false;
    if (minRating && p.rating < Number(minRating)) return false;
    if (inStock === 'true' && p.stock <= 0) return false;
    return true;
  });
  const sorters = {
    'price-asc': (a, b) => a.price - b.price,
    'price-desc': (a, b) => b.price - a.price,
    rating: (a, b) => b.rating - a.rating,
    'name-asc': (a, b) => a.name.localeCompare(b.name),
  };
  if (sorters[sort]) results = [...results].sort(sorters[sort]);
  res.json({ total: results.length, products: results });
});

app.get('/api/products/:id', (req, res) => {
  const product = state.products.find((p) => p.id === Number(req.params.id));
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json(product);
});

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------
app.post('/api/auth/register', (req, res) => {
  const { firstName, lastName, email, password } = req.body || {};
  const errors = {};
  if (!firstName || !String(firstName).trim()) errors.firstName = 'First name is required';
  if (!lastName || !String(lastName).trim()) errors.lastName = 'Last name is required';
  if (!email || !EMAIL_RE.test(email)) errors.email = 'Enter a valid email address';
  const pwProblem = passwordProblem(password);
  if (pwProblem) errors.password = pwProblem;
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', fields: errors });

  const key = email.toLowerCase();
  if (state.users.has(key)) return res.status(409).json({ error: 'An account with this email already exists' });

  const salt = crypto.randomBytes(8).toString('hex');
  const user = {
    id: crypto.randomUUID(),
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    email: key,
    phone: '',
    salt,
    passwordHash: hashPassword(password, salt),
    failedLogins: 0,
    lockedUntil: 0,
    addresses: [],
  };
  state.users.set(key, user);
  loginSession(req.session, user);
  res.status(201).json({ user: publicUser(user) });
});

function loginSession(session, user) {
  // Merge any guest cart into the user's cart.
  const guest = session.guestCart;
  session.userId = user.id;
  session.guestCart = null;
  if (guest && guest.items.length) {
    const cart = cartFor(session);
    for (const item of guest.items) {
      const product = state.products.find((p) => p.id === item.productId);
      const existing = cart.items.find((i) => i.productId === item.productId);
      const qty = Math.min((existing ? existing.quantity : 0) + item.quantity, product.stock);
      if (existing) existing.quantity = qty;
      else cart.items.push({ productId: item.productId, quantity: qty });
    }
    if (guest.coupon && !cart.coupon) cart.coupon = guest.coupon;
  }
}

app.post('/api/auth/login', (req, res) => {
  const { email = '', password = '' } = req.body || {};
  const user = state.users.get(String(email).toLowerCase());
  if (user && user.lockedUntil > Date.now()) {
    return res.status(423).json({ error: `Account locked due to too many failed attempts. Try again in ${LOCK_MINUTES} minutes.` });
  }
  if (!user || hashPassword(password, user.salt) !== user.passwordHash) {
    if (user) {
      user.failedLogins += 1;
      if (user.failedLogins >= MAX_FAILED_LOGINS) {
        user.lockedUntil = Date.now() + LOCK_MINUTES * 60 * 1000;
        user.failedLogins = 0;
        return res.status(423).json({ error: `Account locked due to too many failed attempts. Try again in ${LOCK_MINUTES} minutes.` });
      }
    }
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  user.failedLogins = 0;
  loginSession(req.session, user);
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  state.sessions.delete(req.sid);
  res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not logged in' });
  res.json({ user: publicUser(req.user) });
});

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------
app.get('/api/cart', (req, res) => res.json(cartSummary(cartFor(req.session), req.query.shippingMethod)));

app.post(
  '/api/cart/items',
  asyncSafe((req, res) => {
    const productId = Number(req.body && req.body.productId);
    const rawQty = req.body && req.body.quantity;
    const quantity = rawQty === undefined ? 1 : Number(rawQty);
    const product = state.products.find((p) => p.id === productId);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    if (!Number.isInteger(quantity) || quantity < 1) return res.status(400).json({ error: 'Quantity must be a positive whole number' });
    if (product.stock <= 0) return res.status(409).json({ error: `"${product.name}" is out of stock` });
    const cart = cartFor(req.session);
    addToCart(cart, product, quantity);
    res.status(201).json(cartSummary(cart));
  })
);

app.patch('/api/cart/items/:productId', (req, res) => {
  const cart = cartFor(req.session);
  const item = cart.items.find((i) => i.productId === Number(req.params.productId));
  if (!item) return res.status(404).json({ error: 'Item not in cart' });
  const quantity = Number(req.body && req.body.quantity);
  if (!Number.isInteger(quantity) || quantity < 0) return res.status(400).json({ error: 'Quantity must be a whole number' });
  const product = state.products.find((p) => p.id === item.productId);
  if (quantity > product.stock) return res.status(409).json({ error: `Only ${product.stock} item(s) of "${product.name}" available` });
  if (quantity === 0) cart.items = cart.items.filter((i) => i !== item);
  else item.quantity = quantity;
  res.json(cartSummary(cart));
});

app.delete('/api/cart/items/:productId', (req, res) => {
  const cart = cartFor(req.session);
  cart.items = cart.items.filter((i) => i.productId !== Number(req.params.productId));
  res.json(cartSummary(cart));
});

app.delete('/api/cart', (req, res) => {
  const cart = cartFor(req.session);
  cart.items = [];
  cart.coupon = null;
  res.json(cartSummary(cart));
});

app.post('/api/cart/coupon', (req, res) => {
  const cart = cartFor(req.session);
  const code = String((req.body && req.body.code) || '').trim().toUpperCase();
  const coupon = COUPONS[code];
  if (!coupon) return res.status(400).json({ error: 'Invalid coupon code' });
  if (!cart.items.length) return res.status(400).json({ error: 'Add items to your cart before applying a coupon' });
  const { subtotal } = cartSummary(cart);
  if (coupon.minSubtotal && subtotal < coupon.minSubtotal) {
    return res.status(400).json({ error: `Coupon ${code} requires a minimum subtotal of $${(coupon.minSubtotal / 100).toFixed(2)}` });
  }
  cart.coupon = code;
  res.json(cartSummary(cart));
});

app.delete('/api/cart/coupon', (req, res) => {
  const cart = cartFor(req.session);
  cart.coupon = null;
  res.json(cartSummary(cart));
});

// ---------------------------------------------------------------------------
// Orders / checkout
// ---------------------------------------------------------------------------
function validateAddress(a = {}) {
  const errors = {};
  if (!a.fullName || !String(a.fullName).trim()) errors.fullName = 'Full name is required';
  if (!a.line1 || !String(a.line1).trim()) errors.line1 = 'Address is required';
  if (!a.city || !String(a.city).trim()) errors.city = 'City is required';
  if (!a.state || !String(a.state).trim()) errors.state = 'State is required';
  if (!/^\d{5}$/.test(a.zip || '')) errors.zip = 'ZIP code must be 5 digits';
  if (!/^\d{10}$/.test(String(a.phone || '').replace(/\D/g, ''))) errors.phone = 'Phone number must be 10 digits';
  return errors;
}

function validatePayment(p = {}) {
  const errors = {};
  const number = String(p.cardNumber || '').replace(/\s/g, '');
  if (!p.nameOnCard || !String(p.nameOnCard).trim()) errors.nameOnCard = 'Name on card is required';
  if (!/^\d{16}$/.test(number) || !luhnValid(number)) errors.cardNumber = 'Enter a valid 16 digit card number';
  if (!expiryValid(p.expiry)) errors.expiry = 'Enter a valid future expiry date (MM/YY)';
  if (!/^\d{3}$/.test(p.cvv || '')) errors.cvv = 'CVV must be 3 digits';
  return errors;
}

app.post('/api/orders', requireAuth, (req, res) => {
  const { shippingAddress, payment, shippingMethod = 'standard' } = req.body || {};
  const cart = cartFor(req.session);
  if (!cart.items.length) return res.status(400).json({ error: 'Your cart is empty' });

  const fields = { ...validateAddress(shippingAddress), ...validatePayment(payment) };
  if (!SHIPPING_RATES[shippingMethod]) fields.shippingMethod = 'Choose a valid shipping method';
  if (Object.keys(fields).length) return res.status(400).json({ error: 'Please correct the highlighted fields', fields });

  const summary = cartSummary(cart, shippingMethod);
  for (const item of summary.items) {
    if (item.quantity > item.stock) return res.status(409).json({ error: `"${item.name}" no longer has enough stock` });
  }
  const cardNumber = String(payment.cardNumber).replace(/\s/g, '');
  if (DECLINED_CARDS.has(cardNumber)) return res.status(402).json({ error: 'Payment declined by your bank. Please use a different card.' });

  for (const item of summary.items) {
    state.products.find((p) => p.id === item.productId).stock -= item.quantity;
  }
  const order = {
    id: String(state.nextOrderNumber++),
    userId: req.user.id,
    createdAt: new Date().toISOString(),
    status: 'Placed',
    shippingAddress,
    paymentLast4: cardNumber.slice(-4),
    ...summary,
    items: summary.items.map(({ stock, ...rest }) => rest),
  };
  state.orders.push(order);
  cart.items = [];
  cart.coupon = null;
  res.status(201).json(order);
});

app.get('/api/orders', requireAuth, (req, res) => {
  res.json(state.orders.filter((o) => o.userId === req.user.id).reverse());
});

app.get('/api/orders/:id', requireAuth, (req, res) => {
  const order = state.orders.find((o) => o.id === req.params.id && o.userId === req.user.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json(order);
});

app.post('/api/orders/:id/cancel', requireAuth, (req, res) => {
  const order = state.orders.find((o) => o.id === req.params.id && o.userId === req.user.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (order.status !== 'Placed') return res.status(409).json({ error: `Order cannot be cancelled because it is ${order.status.toLowerCase()}` });
  order.status = 'Cancelled';
  for (const item of order.items) {
    const p = state.products.find((x) => x.id === item.productId);
    if (p) p.stock += item.quantity;
  }
  res.json(order);
});

// ---------------------------------------------------------------------------
// Account management
// ---------------------------------------------------------------------------
app.patch('/api/account/profile', requireAuth, (req, res) => {
  const { firstName, lastName, phone } = req.body || {};
  const errors = {};
  if (firstName !== undefined && !String(firstName).trim()) errors.firstName = 'First name is required';
  if (lastName !== undefined && !String(lastName).trim()) errors.lastName = 'Last name is required';
  if (phone && !/^\d{10}$/.test(String(phone).replace(/\D/g, ''))) errors.phone = 'Phone number must be 10 digits';
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', fields: errors });
  if (firstName !== undefined) req.user.firstName = String(firstName).trim();
  if (lastName !== undefined) req.user.lastName = String(lastName).trim();
  if (phone !== undefined) req.user.phone = String(phone).trim();
  res.json({ user: publicUser(req.user) });
});

app.post('/api/account/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (hashPassword(currentPassword || '', req.user.salt) !== req.user.passwordHash) {
    return res.status(400).json({ error: 'Current password is incorrect' });
  }
  const problem = passwordProblem(newPassword);
  if (problem) return res.status(400).json({ error: problem });
  if (currentPassword === newPassword) return res.status(400).json({ error: 'New password must be different from the current password' });
  req.user.passwordHash = hashPassword(newPassword, req.user.salt);
  res.json({ ok: true });
});

app.get('/api/account/addresses', requireAuth, (req, res) => res.json(req.user.addresses));

app.post('/api/account/addresses', requireAuth, (req, res) => {
  const errors = validateAddress(req.body);
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', fields: errors });
  const { fullName, line1, city, state: st, zip, phone } = req.body;
  const address = { id: crypto.randomUUID(), fullName, line1, city, state: st, zip, phone };
  req.user.addresses.push(address);
  res.status(201).json(address);
});

app.delete('/api/account/addresses/:id', requireAuth, (req, res) => {
  const before = req.user.addresses.length;
  req.user.addresses = req.user.addresses.filter((a) => a.id !== req.params.id);
  if (req.user.addresses.length === before) return res.status(404).json({ error: 'Address not found' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Test support + static frontend
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

if (process.env.NODE_ENV !== 'production') {
  app.post('/api/test/reset', (req, res) => {
    resetState();
    res.json({ ok: true });
  });
}

app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

if (require.main === module) {
  app.listen(PORT, () => console.log(`ShopVerse demo store running at http://localhost:${PORT}`));
}

module.exports = { app, resetState };
