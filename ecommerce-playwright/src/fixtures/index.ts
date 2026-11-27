import { test as base, expect, type PlaywrightTestOptions, type PlaywrightWorkerArgs } from '@playwright/test';
import { ShopApi } from '@api/ShopApi';
import { buildUser } from '@data/factories';
import type { UserData } from '@data/types';
import { AccountPage } from '@pages/AccountPage';
import { CartPage } from '@pages/CartPage';
import { CheckoutPage } from '@pages/CheckoutPage';
import { LoginPage } from '@pages/LoginPage';
import { OrderPage } from '@pages/OrderPage';
import { ProductDetailPage } from '@pages/ProductDetailPage';
import { ProductListPage } from '@pages/ProductListPage';
import { RegisterPage } from '@pages/RegisterPage';

interface Pages {
  loginPage: LoginPage;
  registerPage: RegisterPage;
  productListPage: ProductListPage;
  productDetailPage: ProductDetailPage;
  cartPage: CartPage;
  checkoutPage: CheckoutPage;
  orderPage: OrderPage;
  accountPage: AccountPage;
}

interface UserFixtures {
  /** Typed client for the store's REST API. */
  api: ShopApi;
  /** A brand new registered user, NOT logged in. */
  registeredUser: UserData;
  /** A brand new user that is already logged in (in the browser for UI tests). */
  loggedInUser: UserData;
}

type Fixtures = Pages & UserFixtures;

const registeredUser = async ({ playwright, baseURL }: Pick<PlaywrightWorkerArgs, 'playwright'> & Pick<PlaywrightTestOptions, 'baseURL'>, use: (u: UserData) => Promise<void>) => {
  // Register in a throw-away request context so the test's own session stays logged out.
  const request = await playwright.request.newContext({ baseURL });
  const user = buildUser();
  await new ShopApi(request).register(user);
  await request.dispose();
  await use(user);
};

const loggedInUser = async ({ api }: { api: ShopApi }, use: (u: UserData) => Promise<void>) => {
  const user = buildUser();
  await api.register(user); // registering also starts a session for this client
  await use(user);
};

/**
 * UI test fixture.
 *
 * Every test gets its own browser context, so each test also gets its own
 * session cookie and therefore its own cart. Combined with unique users this
 * keeps tests fully isolated and safe to run in parallel.
 *
 * `api` is built on `context.request`, which shares cookies with the browser:
 * logging in through the API logs the browser in too (much faster than the UI).
 */
export const test = base.extend<Fixtures>({
  loginPage: async ({ page }, use) => use(new LoginPage(page)),
  registerPage: async ({ page }, use) => use(new RegisterPage(page)),
  productListPage: async ({ page }, use) => use(new ProductListPage(page)),
  productDetailPage: async ({ page }, use) => use(new ProductDetailPage(page)),
  cartPage: async ({ page }, use) => use(new CartPage(page)),
  checkoutPage: async ({ page }, use) => use(new CheckoutPage(page)),
  orderPage: async ({ page }, use) => use(new OrderPage(page)),
  accountPage: async ({ page }, use) => use(new AccountPage(page)),

  api: async ({ context }, use) => use(new ShopApi(context.request)),
  registeredUser,
  loggedInUser,
});

/** API-only fixture: no browser is launched, `api` uses Playwright's standalone request context. */
export const apiTest = base.extend<UserFixtures>({
  api: async ({ request }, use) => use(new ShopApi(request)),
  registeredUser,
  loggedInUser,
});

export { expect };
