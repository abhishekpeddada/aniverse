import { expect, Locator, Page } from '@playwright/test';
import type { AddressData, PaymentData, ShippingMethod } from '@data/types';
import { parseMoney } from '@utils/pricing';
import { BasePage } from './BasePage';

export type CheckoutField = keyof AddressData | keyof PaymentData;

export class CheckoutPage extends BasePage {
  protected readonly route = '/checkout';
  readonly form: Locator;
  readonly formError: Locator;
  readonly placeOrderButton: Locator;
  readonly savedAddressSelect: Locator;
  readonly items: Locator;
  readonly shippingCost: Locator;
  readonly total: Locator;

  constructor(page: Page) {
    super(page);
    this.form = page.getByTestId('checkout-form');
    this.formError = this.form.getByTestId('form-error');
    this.placeOrderButton = page.getByTestId('place-order');
    this.savedAddressSelect = page.getByTestId('saved-address-select');
    this.items = page.getByTestId('checkout-item');
    this.shippingCost = page.getByTestId('checkout-summary').getByTestId('summary-shipping');
    this.total = page.getByTestId('checkout-summary').getByTestId('summary-total');
  }

  input(field: CheckoutField): Locator {
    return this.page.getByTestId(`${field}-input`);
  }

  fieldError(field: CheckoutField): Locator {
    return this.page.getByTestId(`${field}-error`);
  }

  async fillAddress(address: Partial<AddressData>) {
    for (const [key, value] of Object.entries(address)) {
      if (value !== undefined) await this.input(key as CheckoutField).fill(value);
    }
  }

  async fillPayment(payment: Partial<PaymentData>) {
    for (const [key, value] of Object.entries(payment)) {
      if (value !== undefined) await this.input(key as CheckoutField).fill(value);
    }
  }

  async chooseShipping(method: ShippingMethod) {
    const before = await this.shippingCost.innerText();
    await this.page.getByTestId(`shipping-${method}`).check();
    if (method === 'express') await expect(this.shippingCost).not.toHaveText(before);
  }

  async chooseSavedAddress(label: string | RegExp) {
    const option = this.savedAddressSelect.locator('option').filter({ hasText: label });
    await this.savedAddressSelect.selectOption((await option.getAttribute('value'))!);
  }

  async placeOrder() {
    await this.placeOrderButton.click();
  }

  async totalCents() {
    return parseMoney(await this.total.innerText());
  }

  async expectFieldError(field: CheckoutField, message: string | RegExp) {
    await expect(this.fieldError(field)).toBeVisible();
    await expect(this.fieldError(field)).toHaveText(message);
  }
}
