import { expect, Locator, Page } from '@playwright/test';
import type { AddressData } from '@data/types';
import { BasePage } from './BasePage';

export type AccountTab = 'profile' | 'password' | 'addresses' | 'orders';

export class AccountPage extends BasePage {
  protected readonly route = '/account';
  readonly heading: Locator;
  readonly panel: Locator;
  readonly formError: Locator;
  readonly formSuccess: Locator;

  // Profile
  readonly firstName: Locator;
  readonly lastName: Locator;
  readonly email: Locator;
  readonly phone: Locator;
  readonly saveProfile: Locator;

  // Password
  readonly currentPassword: Locator;
  readonly newPassword: Locator;
  readonly confirmNewPassword: Locator;
  readonly changePasswordButton: Locator;

  // Addresses
  readonly addressItems: Locator;
  readonly noAddresses: Locator;
  readonly saveAddressButton: Locator;

  // Orders
  readonly orderRows: Locator;
  readonly noOrders: Locator;

  constructor(page: Page) {
    super(page);
    this.heading = page.getByTestId('account-heading');
    this.panel = page.getByTestId('account-panel');
    this.formError = this.panel.getByTestId('form-error');
    this.formSuccess = this.panel.getByTestId('form-success');

    this.firstName = this.panel.getByTestId('firstName-input');
    this.lastName = this.panel.getByTestId('lastName-input');
    this.email = this.panel.getByTestId('email-input');
    this.phone = this.panel.getByTestId('phone-input');
    this.saveProfile = page.getByTestId('save-profile');

    this.currentPassword = page.getByTestId('currentPassword-input');
    this.newPassword = page.getByTestId('newPassword-input');
    this.confirmNewPassword = page.getByTestId('confirmNewPassword-input');
    this.changePasswordButton = page.getByTestId('change-password');

    this.addressItems = page.getByTestId('address-item');
    this.noAddresses = page.getByTestId('no-addresses');
    this.saveAddressButton = page.getByTestId('save-address');

    this.orderRows = page.getByTestId('order-row');
    this.noOrders = page.getByTestId('no-orders');
  }

  async openTab(tab: AccountTab) {
    await this.open(`tab=${tab}`);
  }

  async switchTab(tab: AccountTab) {
    await this.page.getByTestId(`tab-${tab}`).click();
    await expect(this.page.getByTestId(`tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
    await this.waitForReady();
  }

  async updateProfile(data: { firstName?: string; lastName?: string; phone?: string }) {
    if (data.firstName !== undefined) await this.firstName.fill(data.firstName);
    if (data.lastName !== undefined) await this.lastName.fill(data.lastName);
    if (data.phone !== undefined) await this.phone.fill(data.phone);
    await this.saveProfile.click();
  }

  async changePassword(current: string, next: string, confirm = next) {
    await this.currentPassword.fill(current);
    await this.newPassword.fill(next);
    await this.confirmNewPassword.fill(confirm);
    await this.changePasswordButton.click();
  }

  async addAddress(address: AddressData) {
    for (const [key, value] of Object.entries(address)) {
      await this.panel.getByTestId(`${key}-input`).fill(value);
    }
    await this.saveAddressButton.click();
  }

  address(text: string | RegExp): Locator {
    return this.addressItems.filter({ hasText: text });
  }

  orderRow(orderId: string): Locator {
    return this.page.locator(`[data-testid="order-row"][data-order-id="${orderId}"]`);
  }

  async cancelOrder(orderId: string) {
    this.page.once('dialog', (d) => d.accept());
    await this.orderRow(orderId).getByTestId('cancel-order').click();
    await expect(this.orderRow(orderId).getByTestId('order-status')).toHaveText('Cancelled');
  }
}
