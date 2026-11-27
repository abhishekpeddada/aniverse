import { expect, Locator, Page } from '@playwright/test';
import { parseMoney } from '@utils/pricing';
import { BasePage } from './BasePage';

/** Order confirmation / order detail page (#/orders/:id). */
export class OrderPage extends BasePage {
  protected route = '/orders';
  readonly confirmationHeading: Locator;
  readonly orderNumber: Locator;
  readonly status: Locator;
  readonly cardLast4: Locator;
  readonly address: Locator;
  readonly items: Locator;
  readonly total: Locator;
  readonly viewOrdersLink: Locator;

  constructor(page: Page) {
    super(page);
    this.confirmationHeading = page.getByTestId('order-confirmation');
    this.orderNumber = page.getByTestId('order-number');
    this.status = page.getByTestId('order-detail').getByTestId('order-status');
    this.cardLast4 = page.getByTestId('order-card-last4');
    this.address = page.getByTestId('order-address');
    this.items = page.getByTestId('order-item');
    this.total = page.getByTestId('order-detail').getByTestId('summary-total');
    this.viewOrdersLink = page.getByTestId('view-orders');
  }

  async openOrder(id: string) {
    this.route = `/orders/${id}`;
    await this.open();
  }

  /** Waits for the confirmation page after checkout and returns the order number. */
  async waitForConfirmation(): Promise<string> {
    await expect(this.page).toHaveURL(/#\/orders\/\d+\?confirmation=1/);
    await expect(this.confirmationHeading).toHaveText('Thank you for your order!');
    return this.orderNumber.innerText();
  }

  async totalCents() {
    return parseMoney(await this.total.innerText());
  }
}
