import { test, expect } from '@fixtures';
import { CATEGORIES, PRODUCTS, TOTAL_PRODUCTS } from '@data/catalog';
import type { SortOption } from '@pages/ProductListPage';

test.describe('Product filtering', () => {
  test.beforeEach(async ({ productListPage }) => {
    await productListPage.open();
  });

  for (const [categoryId, categoryName] of Object.entries(CATEGORIES)) {
    test(`filters by category: ${categoryName}`, { tag: '@regression' }, async ({ productListPage, api }) => {
      const expected = await api.searchProducts({ category: categoryId });

      await productListPage.filter({ category: categoryId });

      await productListPage.expectResultCount(expected.total);
      const categories = await productListPage.productCategories();
      expect(new Set(categories)).toEqual(new Set([categoryId]));
    });
  }

  test('filters by price range (inclusive)', { tag: ['@smoke', '@regression'] }, async ({ productListPage }) => {
    await productListPage.filter({ minPrice: 20, maxPrice: 50 });

    const prices = await productListPage.productPrices();
    expect(prices.length).toBeGreaterThan(0);
    for (const price of prices) {
      expect(price).toBeGreaterThanOrEqual(2000);
      expect(price).toBeLessThanOrEqual(5000);
    }
    // $49.99 speaker is just inside the upper bound.
    await expect(productListPage.card(PRODUCTS.speaker.name)).toBeVisible();
  });

  test('filters by minimum rating', { tag: '@regression' }, async ({ productListPage }) => {
    await productListPage.filter({ minRating: '4.5' });

    const ratings = await productListPage.productRatings();
    expect(ratings.length).toBeGreaterThan(0);
    expect(ratings.every((r) => r >= 4.5)).toBe(true);
  });

  test('"In stock only" hides sold-out products', { tag: '@regression' }, async ({ productListPage }) => {
    await expect(productListPage.card(PRODUCTS.monitorOutOfStock.name).getByTestId('out-of-stock')).toBeVisible();

    await productListPage.filter({ inStockOnly: true });

    await productListPage.expectResultCount(TOTAL_PRODUCTS - 2);
    await expect(productListPage.card(PRODUCTS.monitorOutOfStock.name)).toHaveCount(0);
    await expect(productListPage.card(PRODUCTS.rainJacketOutOfStock.name)).toHaveCount(0);
    await expect(productListPage.main.getByTestId('out-of-stock')).toHaveCount(0);
  });

  test('combines search with multiple filters', { tag: '@regression' }, async ({ productListPage, api }) => {
    const query = { q: 'wireless', category: 'electronics', maxPrice: 100, inStock: true };
    const expected = await api.searchProducts(query);

    await productListPage.header.search('wireless');
    await productListPage.waitForReady();
    await productListPage.filter({ category: 'electronics', maxPrice: 100, inStockOnly: true });

    expect(await productListPage.productNames()).toEqual(expected.products.map((p) => p.name));
    expect(await productListPage.productNames()).toEqual(['Orbit Wireless Mouse']);
  });

  test('shows no results for an impossible price range', { tag: '@regression' }, async ({ productListPage }) => {
    await productListPage.filter({ minPrice: 1000, maxPrice: 2000 });
    await expect(productListPage.noResults).toBeVisible();
  });

  test('"Clear" resets all filters and sorting', { tag: '@regression' }, async ({ productListPage, page }) => {
    await productListPage.filter({ category: 'books', minRating: '4' });
    await productListPage.sortBy('price-desc');

    await productListPage.clearFilters.click();
    await productListPage.waitForReady();

    await expect(page).toHaveURL(/#\/products$/);
    await productListPage.expectResultCount(TOTAL_PRODUCTS);
    await expect(productListPage.categoryFilter).toHaveValue('');
    await expect(productListPage.sortSelect).toHaveValue('relevance');
  });

  test('applied filters are kept in the URL and restored on reload', { tag: '@regression' }, async ({ productListPage, page }) => {
    await productListPage.filter({ category: 'sports', minPrice: 30 });
    await expect(page).toHaveURL(/category=sports/);
    await expect(page).toHaveURL(/minPrice=30/);

    await page.reload();
    await productListPage.waitForReady();

    await expect(productListPage.categoryFilter).toHaveValue('sports');
    await expect(productListPage.minPrice).toHaveValue('30');
    expect((await productListPage.productPrices()).every((p) => p >= 3000)).toBe(true);
  });
});

test.describe('Product sorting', () => {
  const cases: { option: SortOption; label: string; check: (page: import('@pages/ProductListPage').ProductListPage) => Promise<void> }[] = [
    {
      option: 'price-asc',
      label: 'price low to high',
      check: async (p) => {
        const prices = await p.productPrices();
        expect(prices).toEqual([...prices].sort((a, b) => a - b));
      },
    },
    {
      option: 'price-desc',
      label: 'price high to low',
      check: async (p) => {
        const prices = await p.productPrices();
        expect(prices).toEqual([...prices].sort((a, b) => b - a));
      },
    },
    {
      option: 'rating',
      label: 'customer rating',
      check: async (p) => {
        const ratings = await p.productRatings();
        expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
      },
    },
    {
      option: 'name-asc',
      label: 'name A to Z',
      check: async (p) => {
        const names = await p.productNames();
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      },
    },
  ];

  for (const { option, label, check } of cases) {
    test(`sorts by ${label}`, { tag: '@regression' }, async ({ productListPage }) => {
      await productListPage.open();
      await productListPage.sortBy(option);
      await expect(productListPage.cards).toHaveCount(TOTAL_PRODUCTS);
      await check(productListPage);
    });
  }

  test('sorting keeps the active filters', { tag: '@regression' }, async ({ productListPage }) => {
    await productListPage.open();
    await productListPage.filter({ category: 'books' });
    await productListPage.sortBy('price-asc');

    expect(new Set(await productListPage.productCategories())).toEqual(new Set(['books']));
    const prices = await productListPage.productPrices();
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });
});
