import { test, expect } from '@fixtures';
import { buildUser } from '@data/factories';

test.describe('Login & authentication', () => {
  test('registered user can log in and out', { tag: ['@smoke', '@regression'] }, async ({ loginPage, registeredUser, page }) => {
    await loginPage.open();
    await loginPage.login(registeredUser.email, registeredUser.password);

    await loginPage.expectToast(`Welcome back, ${registeredUser.firstName}!`);
    await expect(loginPage.header.username).toHaveText(registeredUser.firstName);
    await expect(loginPage.header.loginLink).toBeHidden();

    await loginPage.header.logout();
    await loginPage.expectToast('You have been logged out');
    await expect(page).toHaveURL(/#\/login/);
    await expect(loginPage.header.loginLink).toBeVisible();
    await expect(loginPage.header.accountLink).toBeHidden();
  });

  test('email is case-insensitive', { tag: '@regression' }, async ({ loginPage, registeredUser }) => {
    await loginPage.open();
    await loginPage.login(registeredUser.email.toUpperCase(), registeredUser.password);
    await expect(loginPage.header.username).toHaveText(registeredUser.firstName);
  });

  test('shows required errors for empty credentials', { tag: '@regression' }, async ({ loginPage }) => {
    await loginPage.open();
    await loginPage.submit.click();
    await expect(loginPage.emailError).toHaveText('Email is required');
    await expect(loginPage.passwordError).toHaveText('Password is required');
  });

  test('rejects a wrong password', { tag: '@regression' }, async ({ loginPage, registeredUser }) => {
    await loginPage.open();
    await loginPage.login(registeredUser.email, 'WrongPass999');
    await loginPage.expectError('Invalid email or password');
    await expect(loginPage.header.loginLink).toBeVisible();
  });

  test('uses the same message for unknown emails (no account enumeration)', { tag: ['@regression', '@security'] }, async ({ loginPage }) => {
    await loginPage.open();
    await loginPage.login(buildUser().email, 'Whatever123');
    await loginPage.expectError('Invalid email or password');
  });

  test('locks the account after 5 failed attempts', { tag: ['@regression', '@security'] }, async ({ loginPage, registeredUser }) => {
    await loginPage.open();
    for (let attempt = 1; attempt <= 4; attempt++) {
      await loginPage.login(registeredUser.email, `Wrong${attempt}pass`);
      await loginPage.expectError('Invalid email or password');
    }
    await loginPage.login(registeredUser.email, 'Wrong5pass');
    await loginPage.expectError(/Account locked/);

    // Even the correct password is refused while locked.
    await loginPage.login(registeredUser.email, registeredUser.password);
    await loginPage.expectError(/Account locked/);
  });

  test('protected pages redirect to login and return afterwards', { tag: '@regression' }, async ({ accountPage, loginPage, registeredUser, page }) => {
    await page.goto('/#/account');
    await expect(page).toHaveURL(/#\/login\?returnUrl=%2Faccount/);
    await expect(loginPage.loginRequiredNotice).toBeVisible();

    await loginPage.login(registeredUser.email, registeredUser.password);

    await expect(page).toHaveURL(/#\/account$/);
    await accountPage.waitForReady();
    await expect(accountPage.heading).toBeVisible();
  });

  test('session survives a page reload', { tag: '@regression' }, async ({ loggedInUser, productListPage, page }) => {
    await productListPage.open();
    await expect(productListPage.header.username).toHaveText(loggedInUser.firstName);
    await page.reload();
    await expect(productListPage.header.username).toHaveText(loggedInUser.firstName);
  });

  test('sessions are not shared between browser contexts', { tag: ['@regression', '@security'] }, async ({ loggedInUser, browser, baseURL }) => {
    const otherContext = await browser.newContext({ baseURL });
    const otherPage = await otherContext.newPage();
    await otherPage.goto('/#/account');
    await expect(otherPage).toHaveURL(/#\/login/);
    await expect(otherPage.getByTestId('nav-username')).not.toHaveText(loggedInUser.firstName);
    await otherContext.close();
  });

  test('logging out invalidates the session on the server', { tag: ['@regression', '@security'] }, async ({ loggedInUser, productListPage, api }) => {
    await productListPage.open();
    await expect(productListPage.header.username).toHaveText(loggedInUser.firstName);
    await productListPage.header.logout();
    await expect(productListPage.header.loginLink).toBeVisible();

    const me = await api.raw.get('/api/auth/me');
    expect(me.status()).toBe(401);
  });
});
