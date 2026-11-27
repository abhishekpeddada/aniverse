import { test, expect } from '@fixtures';
import { PRODUCTS } from '@data/catalog';
import { ShopApi } from '@api/ShopApi';
import { expectedTotals, formatMoney } from '@utils/pricing';

const { tShirt, testerBook, waterBottle, headphones, lowStockMouse } = PRODUCTS;

test.describe('Shopping cart', () => {
  test('adds a product from the listing and shows it in the cart', { tag: ['@smoke', '@regression'] }, async ({ productListPage, cartPage }) => {
    await productListPage.open();
    await productListPage.addToCart(tShirt.name);
    await expect(productListPage.header.cartCount).toHaveText('1');

    await productListPage.header.openCart();
    await cartPage.waitForReady();

    await expect(cartPage.items).toHaveCount(1);
    await expect(cartPage.quantityOf(tShirt.name)).toHaveValue('1');
    await expect(cartPage.item(tShirt.name).getByTestId('cart-item-total')).toHaveText(formatMoney(tShirt.price));
  });

  test('adding the same product twice increases its quantity', { tag: '@regression' }, async ({ productListPage, cartPage }) => {
    await productListPage.open();
    await productListPage.addToCart(tShirt.name);
    await productListPage.addToCart(tShirt.name);
    await expect(productListPage.header.cartCount).toHaveText('2');

    await cartPage.open();
    await expect(cartPage.items).toHaveCount(1);
    await expect(cartPage.quantityOf(tShirt.name)).toHaveValue('2');
  });

  test('calculates subtotal, tax, shipping and total for several products', { tag: ['@smoke', '@regression'] }, async ({ api, cartPage }) => {
    await api.addToCart(tShirt.id, 2);
    await api.addToCart(testerBook.id, 1);
    await api.addToCart(waterBottle.id, 3);
    const expected = expectedTotals({
      lines: [
        { price: tShirt.price, quantity: 2 },
        { price: testerBook.price, quantity: 1 },
        { price: waterBottle.price, quantity: 3 },
      ],
    });

    await cartPage.open();

    await expect(cartPage.items).toHaveCount(3);
    await expect(cartPage.header.cartCount).toHaveText('6');
    expect(await cartPage.summaryValues()).toEqual(expected);
  });

  test('increase and decrease buttons update quantity and line total', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(waterBottle.id, 1);
    await cartPage.open();
    const line = cartPage.item(waterBottle.name);

    await cartPage.increase(waterBottle.name);
    await cartPage.increase(waterBottle.name);
    await expect(cartPage.quantityOf(waterBottle.name)).toHaveValue('3');
    await expect(line.getByTestId('cart-item-total')).toHaveText(formatMoney(waterBottle.price * 3));
    await expect(cartPage.header.cartCount).toHaveText('3');

    await cartPage.decrease(waterBottle.name);
    await expect(cartPage.quantityOf(waterBottle.name)).toHaveValue('2');
    await expect(line.getByTestId('cart-item-total')).toHaveText(formatMoney(waterBottle.price * 2));
  });

  test('decreasing quantity to zero removes the item', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(waterBottle.id, 1);
    await cartPage.open();

    await cartPage.decrease(waterBottle.name);

    await expect(cartPage.emptyState).toBeVisible();
    await expect(cartPage.header.cartCount).toHaveText('0');
  });

  test('quantity can be typed directly', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(tShirt.id, 1);
    await cartPage.open();

    await cartPage.setQuantity(tShirt.name, 4);

    await expect(cartPage.quantityOf(tShirt.name)).toHaveValue('4');
    await expect(cartPage.summary.subtotal).toHaveText(formatMoney(tShirt.price * 4));
  });

  test('cannot set a quantity above the available stock', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(lowStockMouse.id, 2);
    await cartPage.open();

    await cartPage.setQuantity(lowStockMouse.name, lowStockMouse.stock + 1);

    await cartPage.expectToast(`Only ${lowStockMouse.stock} item(s)`);
    await expect(cartPage.quantityOf(lowStockMouse.name)).toHaveValue('2');
  });

  test('removing an item updates the cart', { tag: '@regression' }, async ({ api, cartPage }) => {
    await api.addToCart(tShirt.id, 1);
    await api.addToCart(testerBook.id, 1);
    await cartPage.open();

    await cartPage.remove(tShirt.name);

    await expect(cartPage.items).toHaveCount(1);
    await expect(cartPage.item(tShirt.name)).toHaveCount(0);
    await expect(cartPage.summary.subtotal).toHaveText(formatMoney(testerBook.price));
  });

  test('clearing the cart shows the empty state', { tag: '@regression' }, async ({ api, cartPage, productListPage }) => {
    await api.addToCart(tShirt.id, 1);
    await api.addToCart(testerBook.id, 2);
    await cartPage.open();

    await cartPage.clearCart();
    await expect(cartPage.header.cartCount).toHaveText('0');

    await cartPage.continueShopping.click();
    await productListPage.waitForReady();
  });

  test('empty cart shows a message and no checkout button', { tag: '@regression' }, async ({ cartPage }) => {
    await cartPage.open();
    await expect(cartPage.emptyState).toContainText('Your cart is empty');
    await expect(cartPage.checkoutButton).toHaveCount(0);
  });

  test.describe('shipping rules', () => {
    test('charges $5.99 standard shipping below $50', { tag: '@regression' }, async ({ api, cartPage }) => {
      await api.addToCart(waterBottle.id, 1); // $12.99
      await cartPage.open();
      await expect(cartPage.summary.shipping).toHaveText('$5.99');
    });

    test('shipping is free from $50', { tag: '@regression' }, async ({ api, cartPage }) => {
      await api.addToCart(headphones.id, 1); // $129.99
      await cartPage.open();
      await expect(cartPage.summary.shipping).toHaveText('FREE');
    });
  });

  test.describe('cart persistence', () => {
    test('guest cart survives a page reload', { tag: '@regression' }, async ({ api, cartPage, page }) => {
      await api.addToCart(tShirt.id, 2);
      await cartPage.open();
      await page.reload();
      await cartPage.waitForReady();
      await expect(cartPage.quantityOf(tShirt.name)).toHaveValue('2');
    });

    test('guest cart is merged into the account on login', { tag: ['@smoke', '@regression'] }, async ({ api, registeredUser, playwright, baseURL, loginPage, cartPage }) => {
      // The user already has a book in their account cart from an earlier visit.
      const earlier = await playwright.request.newContext({ baseURL });
      const earlierApi = new ShopApi(earlier);
      await earlierApi.login(registeredUser.email, registeredUser.password);
      await earlierApi.addToCart(testerBook.id, 1);
      await earlier.dispose();

      // As a guest they add a t-shirt, then log in.
      await api.addToCart(tShirt.id, 1);
      await loginPage.open('returnUrl=%2Fcart');
      await loginPage.login(registeredUser.email, registeredUser.password);

      await cartPage.waitForReady();
      await expect(cartPage.items).toHaveCount(2);
      await expect(cartPage.item(testerBook.name)).toBeVisible();
      await expect(cartPage.item(tShirt.name)).toBeVisible();
      await expect(cartPage.header.cartCount).toHaveText('2');
    });

    test('a logged-in cart follows the user to a new device', { tag: '@regression' }, async ({ api, loggedInUser, browser, baseURL }) => {
      await api.addToCart(waterBottle.id, 2);

      const otherDevice = await browser.newContext({ baseURL });
      const page = await otherDevice.newPage();
      await new ShopApi(otherDevice.request).login(loggedInUser.email, loggedInUser.password);
      await page.goto('/#/cart');

      await expect(page.getByTestId('cart-item')).toHaveCount(1);
      await expect(page.getByTestId('cart-item-qty')).toHaveValue('2');
      await otherDevice.close();
    });

    test('cart is emptied for the browser after logout', { tag: '@regression' }, async ({ api, loggedInUser, cartPage }) => {
      await api.addToCart(tShirt.id, 1);
      await cartPage.open();
      await expect(cartPage.header.cartCount).toHaveText('1');

      await cartPage.header.logout();
      await expect(cartPage.header.cartCount).toHaveText('0');
    });
  });

  test('guests are asked to log in at checkout and return to checkout afterwards', { tag: ['@smoke', '@regression'] }, async ({ api, registeredUser, cartPage, loginPage, checkoutPage, page }) => {
    await api.addToCart(tShirt.id, 1);
    await cartPage.open();

    await cartPage.proceedToCheckout();
    await expect(page).toHaveURL(/#\/login\?returnUrl=%2Fcheckout/);
    await loginPage.login(registeredUser.email, registeredUser.password);

    await checkoutPage.waitForReady();
    await expect(checkoutPage.items).toHaveCount(1);
  });
});
