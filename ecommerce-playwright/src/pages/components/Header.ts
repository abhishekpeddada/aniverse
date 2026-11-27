import { Locator, Page } from '@playwright/test';

/** Site header shown on every page: search, navigation, account and cart links. */
export class Header {
  readonly root: Locator;
  readonly searchInput: Locator;
  readonly searchButton: Locator;
  readonly loginLink: Locator;
  readonly registerLink: Locator;
  readonly accountLink: Locator;
  readonly username: Locator;
  readonly logoutButton: Locator;
  readonly cartLink: Locator;
  readonly cartCount: Locator;

  constructor(private readonly page: Page) {
    this.root = page.locator('header');
    this.searchInput = page.getByTestId('search-input');
    this.searchButton = page.getByTestId('search-button');
    this.loginLink = page.getByTestId('nav-login');
    this.registerLink = page.getByTestId('nav-register');
    this.accountLink = page.getByTestId('nav-account');
    this.username = page.getByTestId('nav-username');
    this.logoutButton = page.getByTestId('nav-logout');
    this.cartLink = page.getByTestId('nav-cart');
    this.cartCount = page.getByTestId('cart-count');
  }

  async search(term: string) {
    await this.searchInput.fill(term);
    await this.searchButton.click();
  }

  async logout() {
    await this.logoutButton.click();
  }

  async openCart() {
    await this.cartLink.click();
  }
}
