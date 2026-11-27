# ShopVerse – Playwright E-commerce Test Automation Framework

A complete, runnable test automation framework built with **Playwright + TypeScript**, together with its own
demo e-commerce store (**ShopVerse**) to test against. Nothing external is needed: the tests start the store for you.

> Why a demo store instead of Amazon/Flipkart? Real marketplaces forbid automated access in their terms,
> block bots with CAPTCHAs, and change daily, so tests against them are flaky and can get your IP blocked.
> ShopVerse behaves like a real shop (accounts, search, cart, coupons, checkout, order history) but is stable.

---

## 🚀 Start here (Windows + VS Code, step by step)

You need **Node.js LTS** (https://nodejs.org) and **VS Code**. Run every command in the VS Code terminal
(**Terminal → New Terminal**).

1. **Get the code** (pick one):
   - With Git: `git clone -b claude/sharp-tesla-l87dse https://github.com/abhishekpeddada/aniverse.git`
   - Without Git: on GitHub switch to branch `claude/sharp-tesla-l87dse` → **Code → Download ZIP** → unzip.

2. **Open the framework folder in VS Code**: **File → Open Folder…** → choose the `ecommerce-playwright` folder
   (the one containing `playwright.config.ts`, *not* the parent `aniverse` folder).

3. **Install dependencies and browsers**:
   ```powershell
   npm install
   npx playwright install
   ```
   If PowerShell says *"running scripts is disabled"*, run once:
   `Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser` (or use `npm.cmd` / `npx.cmd`).

4. **Look at the shop** (optional): `npm start` and open http://localhost:3000 . Press `Ctrl+C` to stop it.

5. **Run the tests**:
   ```powershell
   npm run test:smoke        # 16 critical tests, fastest way to see it working
   npm run test:chromium     # everything on Chrome + API tests
   npm test                  # everything on Chrome, Firefox, Safari(WebKit) and mobile
   npm run report            # open the HTML report of the last run
   ```

6. **Run tests by clicking**: install the **Playwright Test for VSCode** extension (by Microsoft), then open the
   **Testing** panel (flask icon). Click ▶ next to any test; tick **Show browser** to watch it run.

---

## What is covered (128 tests per browser + API)

| Area | Spec file | Scenarios |
|---|---|---|
| Registration | `tests/auth/registration.spec.ts` | success, required fields, 6 invalid emails, weak passwords, confirm mismatch, terms, duplicate email |
| Login & sessions | `tests/auth/login.spec.ts` | login/logout, case-insensitive email, wrong password, no user enumeration, lockout after 5 attempts, protected-page redirect + return, session persistence & isolation |
| Search | `tests/catalog/search.spec.ts` | keyword, case-insensitive, description match, UI vs API, no results, deep links, XSS safety |
| Filter & sort | `tests/catalog/filter-sort.spec.ts` | every category, price range, rating, in-stock, combined filters, clear, URL state, 4 sort orders |
| Product page | `tests/catalog/product-detail.spec.ts` | details, out of stock, 404, quantity, stock limit |
| Cart | `tests/cart/cart.spec.ts` | add/merge lines, totals, +/−, typed qty, stock limit, remove, clear, shipping threshold, guest cart, cart merge on login, cross-device cart |
| Coupons | `tests/cart/coupons.spec.ts` | % off, free shipping, minimum spend, invalid, remove |
| Checkout | `tests/checkout/checkout.spec.ts` | standard/express, coupons, all field validations (data-driven), declined card + retry, saved address, double-click protection, stock decrement |
| Account | `tests/account/account.spec.ts` | profile edit, password change, address book, order history, cancel order, access control |
| End-to-end | `tests/e2e/purchase-journey.spec.ts` | full journey using only the UI |
| API | `tests/api/store-api.spec.ts` | REST contract, validation, auth, orders |

Tags: `@smoke`, `@regression`, `@security`, `@api`, `@e2e` → e.g. `npx playwright test --grep @security`.

## Framework design

```
ecommerce-playwright/
├── demo-app/                 # the system under test (Express + vanilla JS SPA, in-memory data)
├── playwright.config.ts      # browsers, reporters, retries, auto-starts the demo app
├── src/
│   ├── pages/                # Page Object Model (one class per page + Header component)
│   ├── fixtures/index.ts     # custom fixtures: page objects, api client, fresh users
│   ├── api/ShopApi.ts        # typed REST client for fast test setup
│   ├── data/                 # test-data factories, catalogue constants, types
│   └── utils/pricing.ts      # independent pricing "oracle" to verify totals
└── tests/                    # specs grouped by feature
```

Key ideas:

- **Page Object Model**: tests talk to pages (`cartPage.applyCoupon('SAVE10')`), never raw selectors.
- **Fixtures**: ask for `loggedInUser`, `cartPage`, `api`… in the test signature and they are ready.
- **API for setup, UI for the behaviour under test**: e.g. checkout tests fill the cart via API in milliseconds.
- **Full isolation**: every test gets a new browser context and a unique user, so tests run in parallel safely.
- **Stable locators**: `data-testid` attributes, web-first assertions (`expect(...).toHaveText`), no `sleep`s.
- **Independent oracle**: expected totals are calculated by `src/utils/pricing.ts`, not copied from the app.
- **Data-driven tests**: invalid inputs are tables of cases looped into individual tests.
- **Debugging**: screenshots + video on failure, traces on retry, HTML report.

## Writing a new test

```ts
import { test, expect } from '@fixtures';
import { PRODUCTS } from '@data/catalog';

test('my new scenario', { tag: '@regression' }, async ({ loggedInUser, api, cartPage }) => {
  await api.addToCart(PRODUCTS.tShirt.id, 2);   // fast setup
  await cartPage.open();                         // UI under test
  await expect(cartPage.quantityOf(PRODUCTS.tShirt.name)).toHaveValue('2');
});
```

Use `npm run codegen` to record clicks and get locator suggestions.

## Demo store test data

| What | Value |
|---|---|
| Approved cards | `4242 4242 4242 4242`, `5555 5555 5555 4444` (any future MM/YY, any 3-digit CVV) |
| Declined card | `4000 0000 0000 0002` |
| Coupons | `SAVE10` (10% off), `FLAT20` ($20 off ≥ $100), `FREESHIP` |
| Rules | 8% tax, standard shipping $5.99 (free from $50), express $14.99, account locks after 5 bad logins |

Data lives in memory and resets when the server restarts. Set `BASE_URL` to run the suite against a store
that is already running elsewhere.
