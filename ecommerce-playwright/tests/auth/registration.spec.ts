import { test, expect } from '@fixtures';
import { buildUser } from '@data/factories';

test.describe('User registration', () => {
  test.beforeEach(async ({ registerPage }) => {
    await registerPage.open();
  });

  test('new user can register and is logged in automatically', { tag: ['@smoke', '@regression'] }, async ({ registerPage, accountPage, page }) => {
    const user = buildUser({ firstName: 'Ada', lastName: 'Lovelace' });

    await registerPage.register(user);

    await registerPage.expectToast('Account created successfully');
    await expect(page).toHaveURL(/#\/account/);
    await accountPage.waitForReady();
    await expect(accountPage.header.username).toHaveText('Ada');
    await expect(accountPage.header.loginLink).toBeHidden();
    await expect(accountPage.email).toHaveValue(user.email);
  });

  test('shows required field errors when submitting an empty form', { tag: '@regression' }, async ({ registerPage }) => {
    await registerPage.submit.click();

    await registerPage.expectFieldError('firstName', 'First name is required');
    await registerPage.expectFieldError('lastName', 'Last name is required');
    await registerPage.expectFieldError('email', 'Enter a valid email address');
    await registerPage.expectFieldError('password', 'Password must be at least 8 characters');
    await registerPage.expectFieldError('terms', 'You must accept the Terms & Conditions');
    await expect(registerPage.firstName).toHaveAttribute('aria-invalid', 'true');
  });

  for (const email of ['plainaddress', 'missing-at.com', 'user@domain', '@nouser.com', 'user@domain.c', 'user name@domain.com']) {
    test(`rejects invalid email "${email}"`, { tag: '@regression' }, async ({ registerPage }) => {
      await registerPage.fill(buildUser({ email }));
      await registerPage.submit.click();
      await registerPage.expectFieldError('email', 'Enter a valid email address');
    });
  }

  const weakPasswords = [
    { password: 'Ab1', reason: 'too short', message: 'Password must be at least 8 characters' },
    { password: 'onlyletters', reason: 'no digits', message: 'Password must contain at least one letter and one number' },
    { password: '12345678', reason: 'no letters', message: 'Password must contain at least one letter and one number' },
  ];
  for (const { password, reason, message } of weakPasswords) {
    test(`rejects weak password (${reason})`, { tag: '@regression' }, async ({ registerPage }) => {
      await registerPage.fill(buildUser({ password }));
      await registerPage.submit.click();
      await registerPage.expectFieldError('password', message);
    });
  }

  test('requires password confirmation to match', { tag: '@regression' }, async ({ registerPage }) => {
    await registerPage.fill({ ...buildUser(), confirmPassword: 'Different123' });
    await registerPage.submit.click();
    await registerPage.expectFieldError('confirmPassword', 'Passwords do not match');
  });

  test('requires terms and conditions to be accepted', { tag: '@regression' }, async ({ registerPage, page }) => {
    await registerPage.fill({ ...buildUser(), acceptTerms: false });
    await registerPage.submit.click();
    await registerPage.expectFieldError('terms', 'You must accept the Terms & Conditions');
    await expect(page).toHaveURL(/#\/register/);
  });

  test('prevents registering twice with the same email (case-insensitive)', { tag: '@regression' }, async ({ registerPage, registeredUser }) => {
    await registerPage.register(buildUser({ email: registeredUser.email.toUpperCase() }));

    await expect(registerPage.formError).toHaveText('An account with this email already exists');
    await expect(registerPage.header.loginLink).toBeVisible();
  });

  test('links to the login page for existing customers', async ({ page, loginPage }) => {
    await page.getByTestId('go-to-login').click();
    await loginPage.waitForReady();
    await expect(loginPage.form).toBeVisible();
  });
});
