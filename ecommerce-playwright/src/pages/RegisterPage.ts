import { expect, Locator, Page } from '@playwright/test';
import type { UserData } from '@data/types';
import { BasePage } from './BasePage';

export type RegisterField = 'firstName' | 'lastName' | 'email' | 'password' | 'confirmPassword' | 'terms';

export class RegisterPage extends BasePage {
  protected readonly route = '/register';
  readonly form: Locator;
  readonly firstName: Locator;
  readonly lastName: Locator;
  readonly email: Locator;
  readonly password: Locator;
  readonly confirmPassword: Locator;
  readonly terms: Locator;
  readonly submit: Locator;
  readonly formError: Locator;

  constructor(page: Page) {
    super(page);
    this.form = page.getByTestId('register-form');
    this.firstName = page.getByTestId('firstName-input');
    this.lastName = page.getByTestId('lastName-input');
    this.email = page.getByTestId('email-input');
    this.password = page.getByTestId('password-input');
    this.confirmPassword = page.getByTestId('confirmPassword-input');
    this.terms = page.getByTestId('terms-checkbox');
    this.submit = page.getByTestId('register-submit');
    this.formError = this.form.getByTestId('form-error');
  }

  fieldError(field: RegisterField): Locator {
    return this.page.getByTestId(`${field}-error`);
  }

  async fill(user: Partial<UserData> & { confirmPassword?: string; acceptTerms?: boolean }) {
    if (user.firstName !== undefined) await this.firstName.fill(user.firstName);
    if (user.lastName !== undefined) await this.lastName.fill(user.lastName);
    if (user.email !== undefined) await this.email.fill(user.email);
    if (user.password !== undefined) await this.password.fill(user.password);
    const confirm = user.confirmPassword ?? user.password;
    if (confirm !== undefined) await this.confirmPassword.fill(confirm);
    if (user.acceptTerms ?? true) await this.terms.check();
  }

  async register(user: UserData) {
    await this.fill(user);
    await this.submit.click();
  }

  async expectFieldError(field: RegisterField, message: string | RegExp) {
    await expect(this.fieldError(field)).toBeVisible();
    await expect(this.fieldError(field)).toHaveText(message);
  }
}
