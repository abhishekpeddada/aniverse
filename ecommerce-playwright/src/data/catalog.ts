/**
 * Products from the store catalogue that the tests rely on. Keeping them in one
 * place means a catalogue change only needs one update here.
 *
 * Stock-sensitive tests use LOW_STOCK (never ordered by any test) so parallel
 * runs cannot change its stock level. Order-placing tests use the high-stock items.
 */
export const PRODUCTS = {
  headphones: { id: 1, name: 'Aurora Wireless Headphones', price: 12999, category: 'electronics' },
  speaker: { id: 3, name: 'Pulse Bluetooth Speaker', price: 4999, category: 'electronics' },
  monitorOutOfStock: { id: 4, name: 'Vertex 4K Monitor', price: 34999, category: 'electronics' },
  charger: { id: 5, name: 'Echo USB-C Charger', price: 1999, category: 'electronics' },
  lowStockMouse: { id: 6, name: 'Orbit Wireless Mouse', price: 2499, category: 'electronics', stock: 5 },
  testerBook: { id: 7, name: 'The Pragmatic Tester', price: 3999, category: 'books' },
  tShirt: { id: 11, name: 'Classic Cotton T-Shirt', price: 1599, category: 'clothing' },
  rainJacketOutOfStock: { id: 13, name: 'Summit Rain Jacket', price: 11999, category: 'clothing' },
  knifeSet: { id: 16, name: 'ChefPro Knife Set', price: 14999, category: 'home' },
  waterBottle: { id: 22, name: 'Hydra Water Bottle', price: 1299, category: 'sports' },
} as const;

export const CATEGORIES = {
  electronics: 'Electronics',
  books: 'Books',
  clothing: 'Clothing',
  home: 'Home & Kitchen',
  sports: 'Sports',
} as const;

export const TOTAL_PRODUCTS = 22;

export const COUPONS = {
  percent10: 'SAVE10',
  flat20Over100: 'FLAT20',
  freeShipping: 'FREESHIP',
  invalid: 'NOTREAL99',
} as const;
