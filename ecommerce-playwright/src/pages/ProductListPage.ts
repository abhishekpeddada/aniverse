import { expect, Locator, Page } from '@playwright/test';
import { parseMoney } from '@utils/pricing';
import { BasePage } from './BasePage';

export type SortOption = 'relevance' | 'price-asc' | 'price-desc' | 'rating' | 'name-asc';

export interface FilterOptions {
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  minRating?: '4.5' | '4' | '3.5';
  inStockOnly?: boolean;
}

export class ProductListPage extends BasePage {
  protected readonly route = '/products';
  readonly cards: Locator;
  readonly resultsCount: Locator;
  readonly noResults: Locator;
  readonly sortSelect: Locator;
  readonly categoryFilter: Locator;
  readonly minPrice: Locator;
  readonly maxPrice: Locator;
  readonly ratingFilter: Locator;
  readonly inStockFilter: Locator;
  readonly applyFilters: Locator;
  readonly clearFilters: Locator;

  constructor(page: Page) {
    super(page);
    this.cards = page.getByTestId('product-card');
    this.resultsCount = page.getByTestId('results-count');
    this.noResults = page.getByTestId('no-results');
    this.sortSelect = page.getByTestId('sort-select');
    this.categoryFilter = page.getByTestId('filter-category');
    this.minPrice = page.getByTestId('filter-min-price');
    this.maxPrice = page.getByTestId('filter-max-price');
    this.ratingFilter = page.getByTestId('filter-rating');
    this.inStockFilter = page.getByTestId('filter-in-stock');
    this.applyFilters = page.getByTestId('apply-filters');
    this.clearFilters = page.getByTestId('clear-filters');
  }

  card(productName: string): Locator {
    return this.cards.filter({ has: this.page.getByTestId('product-name').getByText(productName, { exact: true }) });
  }

  async filter(options: FilterOptions) {
    if (options.category !== undefined) await this.categoryFilter.selectOption(options.category);
    if (options.minPrice !== undefined) await this.minPrice.fill(String(options.minPrice));
    if (options.maxPrice !== undefined) await this.maxPrice.fill(String(options.maxPrice));
    if (options.minRating !== undefined) await this.ratingFilter.selectOption(options.minRating);
    if (options.inStockOnly !== undefined) await this.inStockFilter.setChecked(options.inStockOnly);
    await this.applyFilters.click();
    await this.waitForReady();
  }

  async sortBy(option: SortOption) {
    await this.sortSelect.selectOption(option);
    await expect(this.page).toHaveURL(option === 'relevance' ? /#\/products/ : new RegExp(`sort=${option}`));
    await this.waitForReady();
  }

  async addToCart(productName: string) {
    await this.card(productName).getByTestId('add-to-cart').click();
    await this.expectToast('Added to cart');
  }

  async openProduct(productName: string) {
    const card = this.card(productName);
    const id = await card.getAttribute('data-product-id');
    await card.getByTestId('product-name').click();
    await this.waitForReady(`/product/${id}`);
  }

  async productNames(): Promise<string[]> {
    return this.cards.getByTestId('product-name').allInnerTexts();
  }

  async productPrices(): Promise<number[]> {
    return (await this.cards.getByTestId('product-price').allInnerTexts()).map(parseMoney);
  }

  async productRatings(): Promise<number[]> {
    const els = await this.cards.getByTestId('product-rating').all();
    return Promise.all(els.map(async (e) => Number(await e.getAttribute('data-rating'))));
  }

  async productCategories(): Promise<string[]> {
    return this.cards.getByTestId('product-category').allInnerTexts();
  }

  async expectResultCount(count: number) {
    await expect(this.resultsCount).toContainText(`${count} result${count === 1 ? '' : 's'}`);
    await expect(this.cards).toHaveCount(count);
  }
}
