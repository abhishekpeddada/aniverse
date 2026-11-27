import { test, expect } from '@fixtures';
import { PRODUCTS, TOTAL_PRODUCTS } from '@data/catalog';

test.describe('Product search', () => {
  test.beforeEach(async ({ productListPage }) => {
    await productListPage.open();
  });

  test('finds a product by keyword from the header search', { tag: ['@smoke', '@regression'] }, async ({ productListPage, page }) => {
    await productListPage.header.search('headphones');

    await expect(page).toHaveURL(/#\/products\?q=headphones/);
    await productListPage.waitForReady();
    await productListPage.expectResultCount(1);
    await expect(productListPage.card(PRODUCTS.headphones.name)).toBeVisible();
    await expect(productListPage.resultsCount).toContainText('for "headphones"');
  });

  test('search is case-insensitive and matches partial words', { tag: '@regression' }, async ({ productListPage }) => {
    await productListPage.header.search('WIRELESS');
    await productListPage.waitForReady();

    const names = await productListPage.productNames();
    expect(names).toEqual(expect.arrayContaining(['Aurora Wireless Headphones', 'Orbit Wireless Mouse']));
    expect(names.length).toBe(2);
  });

  test('search also matches product descriptions', { tag: '@regression' }, async ({ productListPage }) => {
    await productListPage.header.search('detective');
    await productListPage.waitForReady();
    await expect(productListPage.card('Mystery at Midnight')).toBeVisible();
  });

  test('UI results match the search API', { tag: '@regression' }, async ({ productListPage, api }) => {
    const term = 'book';
    const expected = await api.searchProducts({ q: term });

    await productListPage.header.search(term);
    await productListPage.waitForReady();

    await productListPage.expectResultCount(expected.total);
    expect(await productListPage.productNames()).toEqual(expected.products.map((p) => p.name));
  });

  test('shows a helpful message when nothing matches', { tag: '@regression' }, async ({ productListPage }) => {
    await productListPage.header.search('xyzzy-no-such-product');
    await productListPage.waitForReady();

    await expect(productListPage.noResults).toBeVisible();
    await expect(productListPage.noResults).toContainText('No products found');
    await expect(productListPage.cards).toHaveCount(0);
  });

  test('an empty search shows the full catalogue', { tag: '@regression' }, async ({ productListPage }) => {
    await productListPage.header.search('   ');
    await productListPage.waitForReady();
    await productListPage.expectResultCount(TOTAL_PRODUCTS);
  });

  test('search results can be deep-linked and survive a reload', { tag: '@regression' }, async ({ productListPage, page }) => {
    await productListPage.open('q=shoes');
    await expect(productListPage.header.searchInput).toHaveValue('shoes');
    await expect(productListPage.card('Trailblazer Running Shoes')).toBeVisible();

    await page.reload();
    await productListPage.waitForReady();
    await expect(productListPage.header.searchInput).toHaveValue('shoes');
    await productListPage.expectResultCount(1);
  });

  test('search input is rendered safely (no script injection)', { tag: ['@regression', '@security'] }, async ({ productListPage, page }) => {
    let dialogOpened = false;
    page.on('dialog', async (d) => {
      dialogOpened = true;
      await d.dismiss();
    });
    const payload = '<img src=x onerror=alert(1)>';

    await productListPage.header.search(payload);
    await productListPage.waitForReady();

    await expect(productListPage.resultsCount).toContainText(payload);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    expect(dialogOpened).toBe(false);
  });
});
