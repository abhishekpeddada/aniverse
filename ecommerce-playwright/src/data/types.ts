export interface UserData {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
}

export interface AddressData {
  fullName: string;
  line1: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
}

export interface PaymentData {
  nameOnCard: string;
  cardNumber: string;
  expiry: string;
  cvv: string;
}

export type ShippingMethod = 'standard' | 'express';

export interface Product {
  id: number;
  name: string;
  category: string;
  price: number; // cents
  rating: number;
  stock: number;
  description: string;
}

export interface CartLine {
  productId: number;
  name: string;
  price: number;
  quantity: number;
  lineTotal: number;
}

export interface CartSummary {
  items: CartLine[];
  itemCount: number;
  coupon: { code: string; description: string } | null;
  shippingMethod: ShippingMethod;
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
}

export interface Order extends CartSummary {
  id: string;
  status: 'Placed' | 'Cancelled';
  createdAt: string;
  paymentLast4: string;
  shippingAddress: AddressData;
}
