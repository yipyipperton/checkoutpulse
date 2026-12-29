# Store adapters

An adapter maps CheckoutPulse steps onto a storefront. The engine owns timing, retries, screenshots, and failure attribution. Adapters only locate controls, fill forms, and read totals.

## Interface

```ts
interface StoreAdapter {
  id: "fixture" | "shopify" | "woocommerce" | "generic";
  label: string;
  detect(page, url): Promise<boolean>;
  productUrl(config, target): string;
  selectVariant(page): Promise<string>;
  addToCart(page): Promise<void>;
  openCart(page, target): Promise<void>;
  applyCoupon(page, code): Promise<void>;
  startCheckout(page, target): Promise<void>;
  fillContactAndShipping(page): Promise<void>;
  readCartTotalCents(page): Promise<number | undefined>;
  readCheckoutTotals(page): Promise<CheckoutTotals>;
  payWithTestMethod(page, config): Promise<void>;
  waitForConfirmation(page): Promise<void>;
  couponSupported(): boolean;
}
```

`detect` should return true only for a confident match. `auto` tries fixture, Shopify, then WooCommerce, and falls back to generic.

## Fixture

The fixture adapter uses `data-testid` hooks on Northline Goods. It is the supported path for local development and CI.

## Shopify

Looks for `window.Shopify`, `cdn.shopify.com`, or a `myshopify.com` host. Add to cart uses `button[name=add]` and `/cart/add` forms. Checkout uses Shopify's hosted checkout. Payment prefers the Bogus Gateway when it is present. If card fields appear, only the configured test card is filled.

Use a development store with test payments. Do not point CheckoutPulse at a live checkout that can capture real funds.

## WooCommerce

Detects WooCommerce body classes and assets. Checkout fills classic billing fields. Payment prefers Cash on delivery when available; otherwise it attempts Stripe test card fields, including Stripe iframes. Live WooCommerce stores were not verified in this repository.

## Generic

Searches for common labels: Add to cart / bag / basket, Cart, Checkout, coupon fields, email and address inputs, and Pay / Place order buttons. Treat results as a first pass. Custom headless storefronts usually need a dedicated adapter.

## Adding an adapter

1. Implement `StoreAdapter` in `src/adapters/`.
2. Register it in `src/adapters/registry.ts`.
3. Document selectors and payment policy.
4. Add fixture or mocked coverage. Do not require a live merchant site in CI.
