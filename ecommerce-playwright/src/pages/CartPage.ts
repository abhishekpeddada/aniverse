import { expect, Locator, Page } from '@playwright/test';
import { parseMoney } from '@utils/pricing';
import { BasePage } from './BasePage';

export class CartPage extends BasePage {
  protected readonly route = '/cart';
  readonly items: Locator;
  readonly emptyState: Locator;
  readonly continueShopping: Locator;
  readonly clearCartButton: Locator;
  readonly couponInput: Locator;
  readonly applyCouponButton: Locator;
  readonly couponError: Locator;
  readonly appliedCoupon: Locator;
  readonly removeCouponButton: Locator;
  readonly checkoutButton: Locator;
  readonly summary: {
    subtotal: Locator;
    discount: Locator;
    shipping: Locator;
    tax: Locator;
    total: Locator;
  };

  constructor(page: Page) {
    super(page);
    this.items = page.getByTestId('cart-item');
    this.emptyState = page.getByTestId('empty-cart');
    this.continueShopping = page.getByTestId('continue-shopping');
    this.clearCartButton = page.getByTestId('clear-cart');
    this.couponInput = page.getByTestId('coupon-input');
    this.applyCouponButton = page.getByTestId('apply-coupon');
    this.couponError = page.getByTestId('coupon-error');
    this.appliedCoupon = page.getByTestId('applied-coupon');
    this.removeCouponButton = page.getByTestId('remove-coupon');
    this.checkoutButton = page.getByTestId('checkout-button');
    this.summary = {
      subtotal: page.getByTestId('summary-subtotal'),
      discount: page.getByTestId('summary-discount'),
      shipping: page.getByTestId('summary-shipping'),
      tax: page.getByTestId('summary-tax'),
      total: page.getByTestId('summary-total'),
    };
  }

  item(productName: string): Locator {
    return this.items.filter({ has: this.page.getByTestId('cart-item-name').getByText(productName, { exact: true }) });
  }

  quantityOf(productName: string): Locator {
    return this.item(productName).getByTestId('cart-item-qty');
  }

  /** Waits until the cart re-render after a mutation has finished. */
  private async settle() {
    await this.waitForReady();
  }

  async increase(productName: string) {
    await this.item(productName).getByTestId('increase-qty').click();
    await this.settle();
  }

  async decrease(productName: string) {
    await this.item(productName).getByTestId('decrease-qty').click();
    await this.settle();
  }

  async setQuantity(productName: string, quantity: number) {
    const input = this.quantityOf(productName);
    await input.fill(String(quantity));
    await input.blur(); // commits the value and fires "change"
    await this.settle();
  }

  async remove(productName: string) {
    await this.item(productName).getByTestId('remove-item').click();
    await this.settle();
  }

  async applyCoupon(code: string) {
    await this.couponInput.fill(code);
    await this.applyCouponButton.click();
    await this.settle();
  }

  async removeCoupon() {
    await this.removeCouponButton.click();
    await this.settle();
  }

  async clearCart() {
    await this.clearCartButton.click();
    await expect(this.emptyState).toBeVisible();
  }

  /** Reads the order summary. Call after `settle()` so the values are current. */
  async summaryValues() {
    const read = async (l: Locator) => ((await l.count()) ? parseMoney(await l.innerText()) : 0);
    const shippingText = await this.summary.shipping.innerText();
    return {
      subtotal: await read(this.summary.subtotal),
      discount: Math.abs(await read(this.summary.discount)),
      shipping: shippingText === 'FREE' ? 0 : parseMoney(shippingText),
      tax: await read(this.summary.tax),
      total: await read(this.summary.total),
    };
  }

  async proceedToCheckout() {
    await this.checkoutButton.click();
  }
}
