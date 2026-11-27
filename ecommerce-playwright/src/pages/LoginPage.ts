import { expect, Locator, Page } from '@playwright/test';
import { BasePage } from './BasePage';

export class LoginPage extends BasePage {
  protected readonly route = '/login';
  readonly form: Locator;
  readonly email: Locator;
  readonly password: Locator;
  readonly submit: Locator;
  readonly formError: Locator;
  readonly emailError: Locator;
  readonly passwordError: Locator;
  readonly loginRequiredNotice: Locator;
  readonly registerLink: Locator;

  constructor(page: Page) {
    super(page);
    this.form = page.getByTestId('login-form');
    this.email = page.getByTestId('email-input');
    this.password = page.getByTestId('password-input');
    this.submit = page.getByTestId('login-submit');
    this.formError = this.form.getByTestId('form-error');
    this.emailError = page.getByTestId('email-error');
    this.passwordError = page.getByTestId('password-error');
    this.loginRequiredNotice = page.getByTestId('login-required');
    this.registerLink = page.getByTestId('go-to-register');
  }

  async login(email: string, password: string) {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
  }

  async expectError(message: string | RegExp) {
    await expect(this.formError).toBeVisible();
    await expect(this.formError).toHaveText(message);
  }
}
