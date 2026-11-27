import { test, expect } from '@fixtures';
import { PRODUCTS } from '@data/catalog';
import { formatMoney } from '@utils/pricing';

test.describe('Product details', () => {
  test('opening a product from the list shows its details', { tag: ['@smoke', '@regression'] }, async ({ productListPage, productDetailPage, api }) => {
    const product = await api.getProduct(PRODUCTS.testerBook.id);
    await productListPage.open();

    await productListPage.openProduct(product.name);

    await expect(productDetailPage.title).toHaveText(product.name);
    await expect(productDetailPage.price).toHaveText(formatMoney(product.price));
    await expect(productDetailPage.description).toHaveText(product.description);
    await expect(productDetailPage.stockStatus).toContainText('In stock');
  });

  test('out-of-stock product cannot be added to the cart', { tag: '@regression' }, async ({ productDetailPage }) => {
    await productDetailPage.openProduct(PRODUCTS.monitorOutOfStock.id);

    await expect(productDetailPage.stockStatus).toHaveText('Out of stock');
    await expect(productDetailPage.addToCartButton).toHaveCount(0);
    await expect(productDetailPage.quantity).toHaveCount(0);
  });

  test('shows "not found" for an unknown product', { tag: '@regression' }, async ({ productDetailPage }) => {
    await productDetailPage.openProduct(99999);
    await expect(productDetailPage.notFound.getByRole('heading')).toHaveText('Product not found');
  });

  test('adds the chosen quantity to the cart', { tag: '@regression' }, async ({ productDetailPage }) => {
    await productDetailPage.openProduct(PRODUCTS.waterBottle.id);

    await productDetailPage.addToCart(3);

    await productDetailPage.expectToast('Added to cart');
    await expect(productDetailPage.header.cartCount).toHaveText('3');
  });

  test('cannot add more than the available stock', { tag: '@regression' }, async ({ productDetailPage }) => {
    const { id, stock, name } = PRODUCTS.lowStockMouse;
    await productDetailPage.openProduct(id);

    await productDetailPage.addToCart(stock + 1);

    await productDetailPage.expectToast(`Only ${stock} item(s) of "${name}" available`);
    await expect(productDetailPage.toast).toHaveAttribute('data-type', 'error');
    await expect(productDetailPage.header.cartCount).toHaveText('0');
  });
});
