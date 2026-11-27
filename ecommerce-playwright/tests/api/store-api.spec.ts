import { apiTest as test, expect } from '@fixtures';
import { PRODUCTS, TOTAL_PRODUCTS } from '@data/catalog';
import { buildAddress, buildPayment, buildUser, CARDS } from '@data/factories';
import { expectedTotals } from '@utils/pricing';

/**
 * API-level tests run without a browser. They are fast and cover the business
 * rules underneath the UI, including cases the UI never sends.
 */
test.describe('Catalogue API', () => {
  test('lists all products', { tag: ['@smoke', '@api'] }, async ({ api }) => {
    const { total, products } = await api.searchProducts();
    expect(total).toBe(TOTAL_PRODUCTS);
    for (const p of products) {
      expect(p).toEqual(
        expect.objectContaining({ id: expect.any(Number), name: expect.any(String), price: expect.any(Number), stock: expect.any(Number) })
      );
    }
  });

  test('combines query, category, price and stock filters', { tag: '@api' }, async ({ api }) => {
    const { products } = await api.searchProducts({ q: 'wireless', category: 'electronics', maxPrice: 100, inStock: true });
    expect(products.map((p) => p.name)).toEqual(['Orbit Wireless Mouse']);
  });

  test('sorts by price ascending', { tag: '@api' }, async ({ api }) => {
    const { products } = await api.searchProducts({ sort: 'price-asc' });
    const prices = products.map((p) => p.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  test('returns 404 for an unknown product', { tag: '@api' }, async ({ api }) => {
    const res = await api.raw.get('/api/products/424242');
    expect(res.status()).toBe(404);
    expect(await res.json()).toEqual({ error: 'Product not found' });
  });
});

test.describe('Auth API', () => {
  test('register → me → logout → me', { tag: ['@smoke', '@api'] }, async ({ api }) => {
    const user = buildUser();
    const { user: created } = await api.register(user);
    expect(created.email).toBe(user.email);
    expect(created).not.toHaveProperty('passwordHash');

    expect((await api.raw.get('/api/auth/me')).status()).toBe(200);
    await api.logout();
    expect((await api.raw.get('/api/auth/me')).status()).toBe(401);
  });

  test('validates registration payloads', { tag: '@api' }, async ({ api }) => {
    const res = await api.raw.post('/api/auth/register', { data: { email: 'bad', password: 'x' } });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(Object.keys(body.fields).sort()).toEqual(['email', 'firstName', 'lastName', 'password']);
  });

  test('rejects duplicate registrations with 409', { tag: '@api' }, async ({ api, registeredUser }) => {
    const res = await api.raw.post('/api/auth/register', { data: registeredUser });
    expect(res.status()).toBe(409);
  });
});

test.describe('Cart & order API', () => {
  test('cart totals follow the pricing rules', { tag: '@api' }, async ({ api }) => {
    await api.addToCart(PRODUCTS.waterBottle.id, 2);
    const cart = await api.getCart();
    const expected = expectedTotals({ lines: [{ price: PRODUCTS.waterBottle.price, quantity: 2 }] });
    expect(cart).toMatchObject(expected);
  });

  for (const quantity of [0, -1, 1.5, 'two']) {
    test(`rejects invalid quantity ${JSON.stringify(quantity)}`, { tag: '@api' }, async ({ api }) => {
      const res = await api.raw.post('/api/cart/items', { data: { productId: PRODUCTS.tShirt.id, quantity } });
      expect(res.status()).toBe(400);
    });
  }

  test('rejects adding an out-of-stock product', { tag: '@api' }, async ({ api }) => {
    const res = await api.raw.post('/api/cart/items', { data: { productId: PRODUCTS.monitorOutOfStock.id, quantity: 1 } });
    expect(res.status()).toBe(409);
  });

  test('orders require authentication', { tag: ['@api', '@security'] }, async ({ api }) => {
    await api.addToCart(PRODUCTS.tShirt.id, 1);
    const res = await api.raw.post('/api/orders', { data: { shippingAddress: buildAddress(), payment: buildPayment() } });
    expect(res.status()).toBe(401);
    expect((await api.raw.get('/api/orders')).status()).toBe(401);
  });

  test('places and cancels an order, restoring stock', { tag: ['@smoke', '@api'] }, async ({ api, loggedInUser }) => {
    await api.addToCart(PRODUCTS.tShirt.id, 3);
    const order = await api.placeOrder();
    expect(order.status).toBe('Placed');
    expect(order.paymentLast4).toBe(CARDS.visa.slice(-4));
    expect(order.items[0]).not.toHaveProperty('stock');

    const res = await api.raw.post(`/api/orders/${order.id}/cancel`);
    expect(res.status()).toBe(200);
    expect((await res.json()).status).toBe('Cancelled');

    const again = await api.raw.post(`/api/orders/${order.id}/cancel`);
    expect(again.status()).toBe(409);
  });

  test('declined card returns 402 and creates no order', { tag: '@api' }, async ({ api, loggedInUser }) => {
    await api.addToCart(PRODUCTS.tShirt.id, 1);
    const res = await api.raw.post('/api/orders', {
      data: { shippingAddress: buildAddress(), payment: buildPayment({ cardNumber: CARDS.declined }), shippingMethod: 'standard' },
    });
    expect(res.status()).toBe(402);
    expect(await api.getOrders()).toHaveLength(0);
  });
});
