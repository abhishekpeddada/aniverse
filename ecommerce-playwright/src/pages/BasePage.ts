import { expect, Locator, Page } from '@playwright/test';
import { Header } from './components/Header';

/**
 * Shared behaviour for every page object. The store is a hash-routed SPA, so
 * "ready" means the router finished rendering the expected route.
 */
export abstract class BasePage {
  readonly header: Header;
  readonly main: Locator;
  readonly toast: Locator;

  /** Hash route this page lives at, e.g. "/cart". */
  protected abstract readonly route: string;

  constructor(protected readonly page: Page) {
    this.header = new Header(page);
    this.main = page.getByTestId('page');
    this.toast = page.getByTestId('toast');
  }

  /** Opens the page directly. `query` is appended to the hash route. */
  async open(query = '') {
    await this.page.goto(`/#${this.route}${query ? `?${query}` : ''}`);
    await this.waitForReady();
  }

  async waitForReady(route = this.route) {
    await expect(this.main).toHaveAttribute('data-route', route);
    await expect(this.main).toHaveAttribute('aria-busy', 'false');
  }

  async expectToast(text: string | RegExp) {
    await expect(this.toast).toBeVisible();
    await expect(this.toast).toContainText(text);
  }
}
