import { APIRequestContext, APIResponse, expect } from '@playwright/test';
import type { AddressData, CartSummary, Order, PaymentData, Product, ShippingMethod, UserData } from '@data/types';
import { buildAddress, buildPayment } from '@data/factories';

/**
 * Thin typed client over the store's REST API.
 *
 * Used for two things:
 *  1. Fast test setup (create users, fill carts, place orders) so UI tests only
 *     exercise the behaviour they are actually about.
 *  2. API-level tests in tests/api.
 *
 * When built from `page.request` / `context.request` it shares cookies with the
 * browser, so logging in through the API also logs the browser in.
 */
export class ShopApi {
  constructor(private readonly request: APIRequestContext) {}

  private async json<T>(res: APIResponse, expectedStatus?: number): Promise<T> {
    if (expectedStatus !== undefined) {
      expect(res.status(), `${res.url()} -> ${await res.text()}`).toBe(expectedStatus);
    } else {
      expect(res.ok(), `${res.url()} -> ${res.status()} ${await res.text()}`).toBeTruthy();
    }
    return (await res.json()) as T;
  }

  // ----- raw access for negative tests -----
  get raw() {
    return this.request;
  }

  // ----- catalogue -----
  async searchProducts(params: Record<string, string | number | boolean> = {}) {
    const res = await this.request.get('/api/products', { params });
    return this.json<{ total: number; products: Product[] }>(res);
  }

  async getProduct(id: number) {
    return this.json<Product>(await this.request.get(`/api/products/${id}`));
  }

  // ----- auth -----
  async register(user: UserData) {
    const { firstName, lastName, email, password } = user;
    return this.json<{ user: { id: string; email: string } }>(
      await this.request.post('/api/auth/register', { data: { firstName, lastName, email, password } }),
      201
    );
  }

  async login(email: string, password: string) {
    return this.json<{ user: { id: string; email: string } }>(await this.request.post('/api/auth/login', { data: { email, password } }));
  }

  async logout() {
    return this.json(await this.request.post('/api/auth/logout'));
  }

  // ----- cart -----
  async getCart(shippingMethod?: ShippingMethod) {
    return this.json<CartSummary>(await this.request.get('/api/cart', { params: shippingMethod ? { shippingMethod } : {} }));
  }

  async addToCart(productId: number, quantity = 1) {
    return this.json<CartSummary>(await this.request.post('/api/cart/items', { data: { productId, quantity } }), 201);
  }

  async clearCart() {
    return this.json<CartSummary>(await this.request.delete('/api/cart'));
  }

  async applyCoupon(code: string) {
    return this.json<CartSummary>(await this.request.post('/api/cart/coupon', { data: { code } }));
  }

  // ----- orders -----
  async placeOrder(
    opts: { address?: Partial<AddressData>; payment?: Partial<PaymentData>; shippingMethod?: ShippingMethod } = {}
  ) {
    return this.json<Order>(
      await this.request.post('/api/orders', {
        data: {
          shippingAddress: buildAddress(opts.address),
          payment: buildPayment(opts.payment),
          shippingMethod: opts.shippingMethod ?? 'standard',
        },
      }),
      201
    );
  }

  async getOrders() {
    return this.json<Order[]>(await this.request.get('/api/orders'));
  }

  // ----- account -----
  async addAddress(address: AddressData) {
    return this.json<AddressData & { id: string }>(await this.request.post('/api/account/addresses', { data: address }), 201);
  }
}
