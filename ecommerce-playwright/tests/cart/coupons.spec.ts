import { test, expect } from '@fixtures';
import { COUPONS, PRODUCTS } from '@data/catalog';
import { expectedTotals, formatMoney } from '@utils/pricing';

const { testerBook, waterBottle, headphones } = PRODUCTS;

test.describe('Coupons', () => {
  test('SAVE10 takes 10% off the subtotal', { tag: ['@smoke', '@regression'] }, async ({ api, cartPage }) => {
    await api.addToCart(testerBook.id, 2);
    const expected = expectedTotals({ lines: [{ price: testerBook.price, quantity: 2 }], coupon: 'SAVE10' });
    await cartPage.open();

    await cartPage.applyCoupon(COUPONS.percent10);

    await expect(cartPage.appliedCoupon).toContainText('SAVE10');
    await expect(cartPage.summary.discount).toHaveText(`-${formatMoney(expected.discount)}`);
    expect(await cartPage.summaryValues()).toEqual(expected);
  });

  test('coupon codes are case-insensitive', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(testerBook.id, 1);
    await cartPage.open();
    await cartPage.applyCoupon('  save10 ');
    await expect(cartPage.appliedCoupon).toContainText('SAVE10');
  });

  test('FREESHIP removes the shipping charge below the free-shipping threshold', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(waterBottle.id, 1);
    await cartPage.open();
    await expect(cartPage.summary.shipping).toHaveText('$5.99');

    await cartPage.applyCoupon(COUPONS.freeShipping);

    await expect(cartPage.summary.shipping).toHaveText('FREE');
    expect(await cartPage.summaryValues()).toEqual(expectedTotals({ lines: [{ price: waterBottle.price, quantity: 1 }], coupon: 'FREESHIP' }));
  });

  test('FLAT20 requires a $100 subtotal', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(testerBook.id, 1); // $39.99
    await cartPage.open();

    await cartPage.applyCoupon(COUPONS.flat20Over100);
    await expect(cartPage.couponError).toHaveText('Coupon FLAT20 requires a minimum subtotal of $100.00');
    await expect(cartPage.summary.discount).toHaveCount(0);

    await api.addToCart(headphones.id, 1); // now $169.98
    await cartPage.open();
    await cartPage.applyCoupon(COUPONS.flat20Over100);
    await expect(cartPage.summary.discount).toHaveText('-$20.00');
  });

  test('rejects an unknown coupon code', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(testerBook.id, 1);
    await cartPage.open();

    await cartPage.applyCoupon(COUPONS.invalid);

    await expect(cartPage.couponError).toHaveText('Invalid coupon code');
    await expect(cartPage.appliedCoupon).toHaveCount(0);
  });

  test('removing a coupon restores the original totals', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(testerBook.id, 2);
    await api.applyCoupon(COUPONS.percent10);
    await cartPage.open();
    await expect(cartPage.summary.discount).toBeVisible();

    await cartPage.removeCoupon();

    await expect(cartPage.summary.discount).toHaveCount(0);
    await expect(cartPage.couponInput).toBeVisible();
    expect(await cartPage.summaryValues()).toEqual(expectedTotals({ lines: [{ price: testerBook.price, quantity: 2 }] }));
  });
});
