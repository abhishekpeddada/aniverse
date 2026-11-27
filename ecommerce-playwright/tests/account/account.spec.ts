import { test, expect } from '@fixtures';
import { PRODUCTS } from '@data/catalog';
import { buildAddress, buildUser } from '@data/factories';
import { ShopApi } from '@api/ShopApi';
import { formatMoney } from '@utils/pricing';

test.describe('Account management', () => {
  test.describe('profile', () => {
    test('user can update their name and phone', { tag: ['@smoke', '@regression'] }, async ({ loggedInUser, accountPage, page }) => {
      await accountPage.openTab('profile');
      await expect(accountPage.firstName).toHaveValue(loggedInUser.firstName);

      await accountPage.updateProfile({ firstName: 'Grace', lastName: 'Hopper', phone: '5559876543' });

      await expect(accountPage.formSuccess).toHaveText('Profile updated successfully');
      await expect(accountPage.header.username).toHaveText('Grace');

      await page.reload();
      await accountPage.waitForReady();
      await expect(accountPage.firstName).toHaveValue('Grace');
      await expect(accountPage.lastName).toHaveValue('Hopper');
      await expect(accountPage.phone).toHaveValue('5559876543');
    });

    test('email cannot be edited', { tag: '@regression' }, async ({ loggedInUser, accountPage }) => {
      await accountPage.openTab('profile');
      await expect(accountPage.email).toHaveValue(loggedInUser.email);
      await expect(accountPage.email).toBeDisabled();
    });

    test('validates profile fields', { tag: '@regression' }, async ({ loggedInUser, accountPage }) => {
      await accountPage.openTab('profile');

      await accountPage.updateProfile({ firstName: '', phone: '123' });

      await expect(accountPage.formError).toHaveText('Validation failed');
      await expect(accountPage.panel.getByTestId('firstName-error')).toHaveText('First name is required');
      await expect(accountPage.panel.getByTestId('phone-error')).toHaveText('Phone number must be 10 digits');
      await expect(accountPage.header.username).toHaveText(loggedInUser.firstName);
    });
  });

  test.describe('password', () => {
    test('changing the password replaces the old one', { tag: ['@smoke', '@regression'] }, async ({ loggedInUser, accountPage, loginPage }) => {
      const newPassword = 'NewSecret456';
      await accountPage.openTab('password');

      await accountPage.changePassword(loggedInUser.password, newPassword);
      await expect(accountPage.formSuccess).toHaveText('Password updated successfully');

      await accountPage.header.logout();
      await loginPage.waitForReady();
      await loginPage.login(loggedInUser.email, loggedInUser.password);
      await loginPage.expectError('Invalid email or password');

      await loginPage.login(loggedInUser.email, newPassword);
      await expect(loginPage.header.username).toHaveText(loggedInUser.firstName);
    });

    const cases = [
      { name: 'wrong current password', current: 'NotMyPassword1', next: 'NewSecret456', confirm: undefined, error: 'Current password is incorrect', field: 'form' },
      { name: 'weak new password', current: null, next: 'short', confirm: undefined, error: 'Password must be at least 8 characters', field: 'form' },
      { name: 'same as current', current: null, next: null, confirm: undefined, error: 'New password must be different from the current password', field: 'form' },
      { name: 'confirmation mismatch', current: null, next: 'NewSecret456', confirm: 'NewSecret789', error: 'Passwords do not match', field: 'confirmNewPassword' },
    ] as const;
    for (const c of cases) {
      test(`rejects password change: ${c.name}`, { tag: '@regression' }, async ({ loggedInUser, accountPage }) => {
        await accountPage.openTab('password');
        const next = c.next ?? loggedInUser.password;
        await accountPage.changePassword(c.current ?? loggedInUser.password, next, c.confirm ?? next);

        const error = c.field === 'form' ? accountPage.formError : accountPage.panel.getByTestId(`${c.field}-error`);
        await expect(error).toHaveText(c.error);
        await expect(accountPage.formSuccess).toBeHidden();
      });
    }
  });

  test.describe('address book', () => {
    test('user can add and delete addresses', { tag: '@regression' }, async ({ loggedInUser, accountPage }) => {
      await accountPage.openTab('addresses');
      await expect(accountPage.noAddresses).toBeVisible();

      await accountPage.addAddress(buildAddress({ fullName: 'Home Address', line1: '10 Downing St' }));
      await accountPage.expectToast('Address saved');
      await accountPage.addAddress(buildAddress({ fullName: 'Work Address', line1: '1600 Amphitheatre Pkwy' }));

      await expect(accountPage.addressItems).toHaveCount(2);
      await expect(accountPage.address('Home Address')).toContainText('10 Downing St');

      await accountPage.address('Home Address').getByTestId('delete-address').click();
      await accountPage.expectToast('Address deleted');
      await expect(accountPage.addressItems).toHaveCount(1);
      await expect(accountPage.address('Work Address')).toBeVisible();
    });

    test('validates the address form', { tag: '@regression' }, async ({ loggedInUser, accountPage }) => {
      await accountPage.openTab('addresses');

      await accountPage.addAddress(buildAddress({ zip: '12', phone: '1' }));

      await expect(accountPage.panel.getByTestId('zip-error')).toHaveText('ZIP code must be 5 digits');
      await expect(accountPage.panel.getByTestId('phone-error')).toHaveText('Phone number must be 10 digits');
      await expect(accountPage.addressItems).toHaveCount(0);
    });
  });

  test.describe('order history', () => {
    test('new users see an empty order history', { tag: '@regression' }, async ({ loggedInUser, accountPage }) => {
      await accountPage.openTab('orders');
      await expect(accountPage.noOrders).toHaveText('You have not placed any orders yet.');
    });

    test('lists orders newest first and opens order details', { tag: ['@smoke', '@regression'] }, async ({ loggedInUser, api, accountPage, orderPage }) => {
      await api.addToCart(PRODUCTS.tShirt.id, 1);
      const first = await api.placeOrder();
      await api.addToCart(PRODUCTS.waterBottle.id, 2);
      const second = await api.placeOrder({ shippingMethod: 'express' });

      await accountPage.openTab('orders');

      await expect(accountPage.orderRows).toHaveCount(2);
      await expect(accountPage.orderRows.first()).toHaveAttribute('data-order-id', second.id);
      await expect(accountPage.orderRow(first.id).getByTestId('order-total')).toHaveText(formatMoney(first.total));
      await expect(accountPage.orderRow(first.id).getByTestId('order-status')).toHaveText('Placed');

      await accountPage.orderRow(second.id).getByTestId('order-link').click();
      await orderPage.waitForReady(`/orders/${second.id}`);
      await expect(orderPage.orderNumber).toHaveText(second.id);
      await expect(orderPage.items).toHaveCount(1);
    });

    test('user can cancel a placed order', { tag: '@regression' }, async ({ loggedInUser, api, accountPage }) => {
      await api.addToCart(PRODUCTS.tShirt.id, 1);
      const order = await api.placeOrder();
      await accountPage.openTab('orders');

      await accountPage.cancelOrder(order.id);

      await accountPage.expectToast('Order cancelled');
      await expect(accountPage.orderRow(order.id).getByTestId('cancel-order')).toHaveCount(0);
      expect((await api.getOrders())[0].status).toBe('Cancelled');
    });

    test('dismissing the confirmation dialog keeps the order', { tag: '@regression' }, async ({ loggedInUser, api, accountPage, page }) => {
      await api.addToCart(PRODUCTS.tShirt.id, 1);
      const order = await api.placeOrder();
      await accountPage.openTab('orders');

      page.once('dialog', (d) => d.dismiss());
      await accountPage.orderRow(order.id).getByTestId('cancel-order').click();

      await expect(accountPage.orderRow(order.id).getByTestId('order-status')).toHaveText('Placed');
    });

    test("users cannot view another customer's order", { tag: ['@regression', '@security'] }, async ({ loggedInUser, playwright, baseURL, orderPage }) => {
      // Another customer places an order in a separate session.
      const otherRequest = await playwright.request.newContext({ baseURL });
      const other = new ShopApi(otherRequest);
      await other.register(buildUser());
      await other.addToCart(PRODUCTS.tShirt.id, 1);
      const theirOrder = await other.placeOrder();
      await otherRequest.dispose();

      await orderPage.openOrder(theirOrder.id);

      await expect(orderPage.main.getByTestId('not-found')).toContainText('Order not found');
    });
  });

  test('account tabs are reachable by clicking', { tag: '@regression' }, async ({ loggedInUser, accountPage, page }) => {
    await accountPage.open();
    for (const tab of ['password', 'addresses', 'orders', 'profile'] as const) {
      await accountPage.switchTab(tab);
      await expect(page).toHaveURL(new RegExp(`tab=${tab}`));
    }
  });
});
