import { test, expect } from '@fixtures';
import { COUPONS, PRODUCTS } from '@data/catalog';
import { buildAddress, buildPayment, CARDS, pastExpiry } from '@data/factories';
import type { CheckoutField } from '@pages/CheckoutPage';
import { expectedTotals, formatMoney } from '@utils/pricing';

const { tShirt, waterBottle, charger } = PRODUCTS;

test.describe('Checkout', () => {
  // Every checkout test starts logged in with a fresh user who has items in the cart.
  test.beforeEach(async ({ loggedInUser, api }) => {
    await api.addToCart(tShirt.id, 2);
    await api.addToCart(waterBottle.id, 1);
  });

  const lines = [
    { price: tShirt.price, quantity: 2 },
    { price: waterBottle.price, quantity: 1 },
  ];

  test('places an order with standard shipping', { tag: ['@smoke', '@regression'] }, async ({ checkoutPage, orderPage, api }) => {
    const expected = expectedTotals({ lines });
    await checkoutPage.open();
    await expect(checkoutPage.items).toHaveCount(2);
    expect(await checkoutPage.totalCents()).toBe(expected.total);

    await checkoutPage.fillAddress(buildAddress());
    await checkoutPage.fillPayment(buildPayment());
    await checkoutPage.placeOrder();

    const orderNumber = await orderPage.waitForConfirmation();
    expect(orderNumber).toMatch(/^\d{6}$/);
    await expect(orderPage.status).toHaveText('Placed');
    await expect(orderPage.cardLast4).toHaveText(CARDS.visa.slice(-4));
    await expect(orderPage.items).toHaveCount(2);
    expect(await orderPage.totalCents()).toBe(expected.total);
    await expect(orderPage.header.cartCount).toHaveText('0');

    // Server state agrees with what the UI shows.
    const [order] = await api.getOrders();
    expect(order.id).toBe(orderNumber);
    expect(order.total).toBe(expected.total);
    expect((await api.getCart()).items).toHaveLength(0);
  });

  test('express shipping updates the total', { tag: '@regression' }, async ({ checkoutPage, orderPage }) => {
    const expected = expectedTotals({ lines, shippingMethod: 'express' });
    await checkoutPage.open();

    await checkoutPage.chooseShipping('express');

    await expect(checkoutPage.shippingCost).toHaveText('$14.99');
    await expect(checkoutPage.total).toHaveText(formatMoney(expected.total));

    await checkoutPage.fillAddress(buildAddress());
    await checkoutPage.fillPayment(buildPayment());
    await checkoutPage.placeOrder();
    await orderPage.waitForConfirmation();
    expect(await orderPage.totalCents()).toBe(expected.total);
  });

  test('a coupon applied in the cart is honoured at checkout', { tag: '@regression' }, async ({ api, checkoutPage, orderPage }) => {
    await api.applyCoupon(COUPONS.percent10);
    const expected = expectedTotals({ lines, coupon: 'SAVE10' });
    await checkoutPage.open();
    expect(await checkoutPage.totalCents()).toBe(expected.total);

    await checkoutPage.fillAddress(buildAddress());
    await checkoutPage.fillPayment(buildPayment());
    await checkoutPage.placeOrder();

    await orderPage.waitForConfirmation();
    await expect(orderPage.main.getByTestId('summary-discount')).toHaveText(`-${formatMoney(expected.discount)}`);
  });

  test('shows errors for every required field', { tag: '@regression' }, async ({ checkoutPage }) => {
    await checkoutPage.open();
    await checkoutPage.fillAddress({ fullName: '', phone: '' });
    await checkoutPage.fillPayment({ nameOnCard: '' });

    await checkoutPage.placeOrder();

    await expect(checkoutPage.formError).toHaveText('Please correct the highlighted fields');
    const expectedErrors: [CheckoutField, string][] = [
      ['fullName', 'Full name is required'],
      ['line1', 'Address is required'],
      ['city', 'City is required'],
      ['state', 'State is required'],
      ['zip', 'ZIP code must be 5 digits'],
      ['phone', 'Phone number must be 10 digits'],
      ['nameOnCard', 'Name on card is required'],
      ['cardNumber', 'Enter a valid 16 digit card number'],
      ['expiry', 'Enter a valid future expiry date (MM/YY)'],
      ['cvv', 'CVV must be 3 digits'],
    ];
    for (const [field, message] of expectedErrors) {
      await checkoutPage.expectFieldError(field, message);
    }
  });

  // Data-driven negative tests: each row breaks exactly one field.
  const invalidInputs: { field: CheckoutField; value: string; message: string; why: string }[] = [
    { field: 'zip', value: '1234', message: 'ZIP code must be 5 digits', why: 'ZIP too short' },
    { field: 'zip', value: 'ABCDE', message: 'ZIP code must be 5 digits', why: 'ZIP not numeric' },
    { field: 'phone', value: '555-1234', message: 'Phone number must be 10 digits', why: 'phone too short' },
    { field: 'cardNumber', value: '4242 4242 4242', message: 'Enter a valid 16 digit card number', why: 'card too short' },
    { field: 'cardNumber', value: CARDS.invalidLuhn, message: 'Enter a valid 16 digit card number', why: 'card fails Luhn check (server-side)' },
    { field: 'expiry', value: '13/30', message: 'Enter a valid future expiry date (MM/YY)', why: 'invalid month' },
    { field: 'expiry', value: pastExpiry(), message: 'Enter a valid future expiry date (MM/YY)', why: 'expired card (server-side)' },
    { field: 'cvv', value: '12', message: 'CVV must be 3 digits', why: 'CVV too short' },
  ];
  for (const { field, value, message, why } of invalidInputs) {
    test(`rejects invalid ${field}: ${why}`, { tag: '@regression' }, async ({ checkoutPage, page }) => {
      await checkoutPage.open();
      await checkoutPage.fillAddress(buildAddress());
      await checkoutPage.fillPayment(buildPayment());
      await checkoutPage.input(field).fill(value);

      await checkoutPage.placeOrder();

      await checkoutPage.expectFieldError(field, message);
      await expect(page).toHaveURL(/#\/checkout/);
    });
  }

  test('a declined card keeps the user on checkout with the cart intact', { tag: ['@smoke', '@regression'] }, async ({ checkoutPage, api, page }) => {
    await checkoutPage.open();
    await checkoutPage.fillAddress(buildAddress());
    await checkoutPage.fillPayment(buildPayment({ cardNumber: CARDS.declined }));

    await checkoutPage.placeOrder();

    await expect(checkoutPage.formError).toHaveText('Payment declined by your bank. Please use a different card.');
    await expect(page).toHaveURL(/#\/checkout/);
    await expect(checkoutPage.placeOrderButton).toBeEnabled();
    expect((await api.getCart()).itemCount).toBe(3);
    expect(await api.getOrders()).toHaveLength(0);

    // Retrying with a good card succeeds.
    await checkoutPage.fillPayment({ cardNumber: CARDS.mastercard });
    await checkoutPage.placeOrder();
    await expect(page).toHaveURL(/confirmation=1/);
  });

  test('a saved address can be used to fill the form', { tag: '@regression' }, async ({ api, checkoutPage, orderPage }) => {
    const saved = buildAddress({ fullName: 'Grace Hopper', line1: '1 Navy Way', city: 'Arlington', state: 'VA', zip: '22202' });
    await api.addAddress(saved);
    await checkoutPage.open();

    await checkoutPage.chooseSavedAddress('Grace Hopper');

    await expect(checkoutPage.input('line1')).toHaveValue(saved.line1);
    await expect(checkoutPage.input('zip')).toHaveValue(saved.zip);
    await checkoutPage.fillPayment(buildPayment());
    await checkoutPage.placeOrder();
    await orderPage.waitForConfirmation();
    await expect(orderPage.address).toContainText('Grace Hopper, 1 Navy Way, Arlington, VA 22202');
  });

  test('double clicking "Place order" creates only one order', { tag: ['@regression'] }, async ({ checkoutPage, orderPage, api }) => {
    await checkoutPage.open();
    await checkoutPage.fillAddress(buildAddress());
    await checkoutPage.fillPayment(buildPayment());

    await checkoutPage.placeOrderButton.dblclick();

    await orderPage.waitForConfirmation();
    expect(await api.getOrders()).toHaveLength(1);
  });

  test('checkout with an empty cart shows the empty state', { tag: '@regression' }, async ({ api, checkoutPage }) => {
    await api.clearCart();
    await checkoutPage.open();
    await expect(checkoutPage.main.getByTestId('empty-cart')).toBeVisible();
    await expect(checkoutPage.placeOrderButton).toHaveCount(0);
  });

  test('ordering reduces product stock', { tag: '@regression' }, async ({ api, checkoutPage, orderPage }) => {
    await api.clearCart();
    await api.addToCart(charger.id, 2);
    const before = (await api.getProduct(charger.id)).stock;
    await checkoutPage.open();

    await checkoutPage.fillAddress(buildAddress());
    await checkoutPage.fillPayment(buildPayment());
    await checkoutPage.placeOrder();
    await orderPage.waitForConfirmation();

    // Other parallel tests may also order chargers, so stock must have dropped by *at least* 2.
    expect((await api.getProduct(charger.id)).stock).toBeLessThanOrEqual(before - 2);
  });
});
