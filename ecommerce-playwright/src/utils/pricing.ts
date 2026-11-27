import type { ShippingMethod } from '@data/types';

/**
 * Independent implementation of the store's pricing rules. Tests compute the
 * expected totals with this "oracle" instead of trusting numbers from the app.
 */
export const TAX_RATE = 0.08;
export const FREE_SHIPPING_THRESHOLD = 5000;
export const SHIPPING = { standard: 599, express: 1499 } as const;

export interface PricingInput {
  lines: { price: number; quantity: number }[];
  coupon?: 'SAVE10' | 'FLAT20' | 'FREESHIP';
  shippingMethod?: ShippingMethod;
}

export function expectedTotals({ lines, coupon, shippingMethod = 'standard' }: PricingInput) {
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  let discount = 0;
  if (coupon === 'SAVE10') discount = Math.round(subtotal * 0.1);
  if (coupon === 'FLAT20') discount = Math.min(2000, subtotal);
  const afterDiscount = subtotal - discount;

  let shipping = 0;
  if (lines.length) {
    if (shippingMethod === 'express') shipping = SHIPPING.express;
    else if (afterDiscount >= FREE_SHIPPING_THRESHOLD || coupon === 'FREESHIP') shipping = 0;
    else shipping = SHIPPING.standard;
  }
  const tax = Math.round(afterDiscount * TAX_RATE);
  return { subtotal, discount, shipping, tax, total: afterDiscount + shipping + tax };
}

/** Formats cents the same way the UI does: $12.34 */
export const formatMoney = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Parses "$1,234.56" or "-$5.00" into cents. */
export function parseMoney(text: string): number {
  const negative = text.trim().startsWith('-');
  const value = Math.round(Number(text.replace(/[^0-9.]/g, '')) * 100);
  return negative ? -value : value;
}
