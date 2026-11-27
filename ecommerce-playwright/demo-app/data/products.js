// Seed catalogue for the ShopVerse demo store.
// Prices are stored in cents to avoid floating point rounding problems.
'use strict';

const products = [
  // Electronics
  { id: 1, name: 'Aurora Wireless Headphones', category: 'electronics', price: 12999, rating: 4.6, stock: 120, description: 'Over-ear noise cancelling headphones with 40 hour battery life.' },
  { id: 2, name: 'Nimbus Smart Watch', category: 'electronics', price: 19999, rating: 4.3, stock: 80, description: 'Fitness tracking smart watch with heart rate monitor and GPS.' },
  { id: 3, name: 'Pulse Bluetooth Speaker', category: 'electronics', price: 4999, rating: 4.1, stock: 200, description: 'Portable waterproof speaker with deep bass.' },
  { id: 4, name: 'Vertex 4K Monitor', category: 'electronics', price: 34999, rating: 4.7, stock: 0, description: '27 inch 4K UHD monitor with HDR support.' },
  { id: 5, name: 'Echo USB-C Charger', category: 'electronics', price: 1999, rating: 3.9, stock: 500, description: 'Fast 65W USB-C wall charger.' },
  { id: 6, name: 'Orbit Wireless Mouse', category: 'electronics', price: 2499, rating: 4.4, stock: 5, description: 'Ergonomic wireless mouse with silent clicks.' },

  // Books
  { id: 7, name: 'The Pragmatic Tester', category: 'books', price: 3999, rating: 4.8, stock: 150, description: 'A practical guide to software testing and automation.' },
  { id: 8, name: 'Clean Automation', category: 'books', price: 2999, rating: 4.5, stock: 90, description: 'Writing maintainable test automation frameworks.' },
  { id: 9, name: 'Mystery at Midnight', category: 'books', price: 1499, rating: 4.0, stock: 60, description: 'A gripping detective novel.' },
  { id: 10, name: 'Cooking for Engineers', category: 'books', price: 2499, rating: 3.6, stock: 40, description: 'Recipes explained with precision.' },

  // Clothing
  { id: 11, name: 'Classic Cotton T-Shirt', category: 'clothing', price: 1599, rating: 4.2, stock: 300, description: '100% organic cotton crew neck t-shirt.' },
  { id: 12, name: 'Trailblazer Running Shoes', category: 'clothing', price: 8999, rating: 4.5, stock: 70, description: 'Lightweight running shoes with responsive cushioning.' },
  { id: 13, name: 'Summit Rain Jacket', category: 'clothing', price: 11999, rating: 4.4, stock: 0, description: 'Waterproof breathable jacket for hiking.' },
  { id: 14, name: 'Denim Slim Jeans', category: 'clothing', price: 5999, rating: 3.8, stock: 110, description: 'Stretch denim jeans with a slim fit.' },

  // Home & Kitchen
  { id: 15, name: 'Barista Coffee Maker', category: 'home', price: 7999, rating: 4.3, stock: 45, description: 'Programmable drip coffee maker with thermal carafe.' },
  { id: 16, name: 'ChefPro Knife Set', category: 'home', price: 14999, rating: 4.9, stock: 25, description: 'Eight piece stainless steel knife set with block.' },
  { id: 17, name: 'Cozy Throw Blanket', category: 'home', price: 3499, rating: 4.6, stock: 130, description: 'Soft fleece throw blanket.' },
  { id: 18, name: 'Lumen Desk Lamp', category: 'home', price: 2999, rating: 4.0, stock: 85, description: 'LED desk lamp with adjustable brightness.' },

  // Sports
  { id: 19, name: 'Flex Yoga Mat', category: 'sports', price: 2999, rating: 4.4, stock: 140, description: 'Non-slip 6mm yoga mat.' },
  { id: 20, name: 'Iron Grip Dumbbells', category: 'sports', price: 6999, rating: 4.2, stock: 35, description: 'Pair of adjustable dumbbells, 2-20 kg.' },
  { id: 21, name: 'Velocity Road Bike Helmet', category: 'sports', price: 5499, rating: 4.7, stock: 50, description: 'Lightweight ventilated cycling helmet.' },
  { id: 22, name: 'Hydra Water Bottle', category: 'sports', price: 1299, rating: 4.1, stock: 400, description: 'Insulated stainless steel bottle, 750ml.' },
];

const categories = [
  { id: 'electronics', name: 'Electronics' },
  { id: 'books', name: 'Books' },
  { id: 'clothing', name: 'Clothing' },
  { id: 'home', name: 'Home & Kitchen' },
  { id: 'sports', name: 'Sports' },
];

module.exports = { products, categories };
