import { Locator, Page } from '@playwright/test';
import { BasePage } from './BasePage';

export class ProductDetailPage extends BasePage {
  protected route = '/product';
  readonly title: Locator;
  readonly price: Locator;
  readonly description: Locator;
  readonly stockStatus: Locator;
  readonly quantity: Locator;
  readonly addToCartButton: Locator;
  readonly notFound: Locator;

  constructor(page: Page) {
    super(page);
    this.title = page.getByTestId('product-title');
    this.price = page.getByTestId('product-detail').getByTestId('product-price');
    this.description = page.getByTestId('product-description');
    this.stockStatus = page.getByTestId('stock-status');
    this.quantity = page.getByTestId('quantity-input');
    this.addToCartButton = page.getByTestId('add-to-cart');
    this.notFound = page.getByTestId('not-found');
  }

  async openProduct(id: number | string) {
    this.route = `/product/${id}`;
    await this.open();
  }

  async addToCart(quantity = 1) {
    await this.quantity.fill(String(quantity));
    await this.addToCartButton.click();
  }
}
