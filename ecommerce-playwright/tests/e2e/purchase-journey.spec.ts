import { test, expect } from '@fixtures';
import { COUPONS, PRODUCTS } from '@data/catalog';
import { buildAddress, buildPayment, buildUser } from '@data/factories';
import { expectedTotals } from '@utils/pricing';

/**
 * Full customer journey through the UI only - no API shortcuts. This is the
 * single most important flow for the business, so it is part of @smoke and runs
 * on every browser including mobile.
 */
test('new customer: register → search → filter → cart → coupon → checkout → order history', { tag: ['@smoke', '@e2e'] }, async ({
  page,
  registerPage,
  productListPage,
  productDetailPage,
  cartPage,
  checkoutPage,
  orderPage,
  accountPage,
}) => {
  const user = buildUser({ firstName: 'Journey' });
  const { headphones, testerBook } = PRODUCTS;

  await test.step('register a new account', async () => {
    await registerPage.open();
    await registerPage.register(user);
    await expect(registerPage.header.username).toHaveText('Journey');
  });

  await test.step('search for headphones and add them from the detail page', async () => {
    await productListPage.header.search('headphones');
    await productListPage.waitForReady();
    await productListPage.openProduct(headphones.name);
    await productDetailPage.addToCart(1);
    await expect(productDetailPage.header.cartCount).toHaveText('1');
  });

  await test.step('filter books by rating and add the top book from the list', async () => {
    await productListPage.open();
    await productListPage.filter({ category: 'books', minRating: '4.5' });
    await productListPage.sortBy('rating');
    expect((await productListPage.productNames())[0]).toBe(testerBook.name);
    await productListPage.addToCart(testerBook.name);
    await expect(productListPage.header.cartCount).toHaveText('2');
  });

  await test.step('review the cart and apply a coupon', async () => {
    await productListPage.header.openCart();
    await cartPage.waitForReady();
    await expect(cartPage.items).toHaveCount(2);
    await cartPage.applyCoupon(COUPONS.percent10);
    await expect(cartPage.appliedCoupon).toBeVisible();
    await cartPage.proceedToCheckout();
    await checkoutPage.waitForReady();
  });

  const expected = expectedTotals({
    lines: [
      { price: headphones.price, quantity: 1 },
      { price: testerBook.price, quantity: 1 },
    ],
    coupon: 'SAVE10',
  });

  let orderNumber = '';
  await test.step('check out', async () => {
    expect(await checkoutPage.totalCents()).toBe(expected.total);
    await checkoutPage.fillAddress(buildAddress({ fullName: 'Journey Shopper' }));
    await checkoutPage.fillPayment(buildPayment());
    await checkoutPage.placeOrder();
    orderNumber = await orderPage.waitForConfirmation();
    expect(await orderPage.totalCents()).toBe(expected.total);
    await expect(orderPage.header.cartCount).toHaveText('0');
  });

  await test.step('see the order in the order history', async () => {
    await orderPage.viewOrdersLink.click();
    await accountPage.waitForReady();
    await expect(accountPage.orderRows).toHaveCount(1);
    await expect(accountPage.orderRow(orderNumber).getByTestId('order-status')).toHaveText('Placed');
    await expect(page).toHaveURL(/tab=orders/);
  });
});
