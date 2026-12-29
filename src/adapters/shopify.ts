import type { Page } from "playwright";
import type { AuditConfig } from "../types.js";
import { assertTestCard } from "../safety/payment.js";
import { clickFirst, fillFirst, firstVisible, moneyFrom, preserveQuery } from "./helpers.js";
import type { CheckoutTotals, StoreAdapter } from "./types.js";

/**
 * Shopify adapter for Online Store 2.0 themes and the Bogus test gateway.
 * Live Shopify stores were not exercised in this repository's automated tests.
 */
export const shopifyAdapter: StoreAdapter = {
  id: "shopify",
  label: "Shopify",

  async detect(page, url) {
    if (url.hostname.endsWith("myshopify.com")) return true;
    const shopify = await page.evaluate(() => {
      const w = window as unknown as { Shopify?: unknown };
      return Boolean(w.Shopify) || Boolean(document.querySelector('link[href*="cdn.shopify.com"], script[src*="cdn.shopify.com"]'));
    }).catch(() => false);
    return shopify;
  },

  productUrl(config, target) {
    if (config.productPath) return preserveQuery(target, config.productPath);
    if (target.pathname.includes("/products/")) return target.toString();
    return target.toString();
  },

  async selectVariant(page) {
    const select = await firstVisible(page, [
      "select[name='id']",
      "variant-selects select",
      "select[name='options[Size]']",
      "fieldset input[type='radio']",
    ]);
    if (!select) return "default";
    const tag = await select.evaluate((el) => el.tagName.toLowerCase());
    if (tag === "select") {
      const values = await select.locator("option").evaluateAll((opts) =>
        opts.map((o) => (o as HTMLOptionElement).value).filter(Boolean),
      );
      if (values[0]) await select.selectOption(values[0]);
      return values[0] ?? "default";
    }
    await select.check();
    return "radio";
  },

  async addToCart(page) {
    await clickFirst(page, [
      "button[name='add']",
      "button[type='submit'][name='add']",
      "form[action*='/cart/add'] button[type='submit']",
      "button:has-text('Add to cart')",
    ]);
    await page.waitForLoadState("domcontentloaded");
  },

  async openCart(page, target) {
    if (!page.url().includes("/cart")) {
      const cartLink = await firstVisible(page, ["a[href='/cart']", "a[href*='/cart']", "#cart-icon-bubble"]);
      if (cartLink) await cartLink.click();
      else await page.goto(new URL("/cart", target.origin).toString(), { waitUntil: "domcontentloaded" });
    }
    await page.waitForSelector("form[action='/cart'], cart-items, .cart, #cart", { timeout: 10_000 });
  },

  async applyCoupon(page, code) {
    const filled = await fillFirst(page, ["input[name='discount']", "input[name='reductions']", "#checkout_reduction_code"], code);
    if (!filled) throw new Error("Shopify coupon field was not found on this step.");
    await clickFirst(page, ["button:has-text('Apply')", "button[name='commit']"]);
  },

  async startCheckout(page) {
    await clickFirst(page, [
      "button[name='checkout']",
      "input[name='checkout']",
      "button:has-text('Check out')",
      "a[href*='/checkout']",
    ]);
    await page.waitForURL(/checkout/, { timeout: 15_000 });
  },

  async fillContactAndShipping(page) {
    await fillFirst(page, ["input[name='email']", "#email", "input[type='email']"], "buyer@example.test");
    await fillFirst(page, ["input[name='firstName']", "input[autocomplete='given-name']"], "CheckoutPulse");
    await fillFirst(page, ["input[name='lastName']", "input[autocomplete='family-name']"], "Tester");
    await fillFirst(page, ["input[name='address1']", "input[autocomplete='address-line1']"], "100 Market Street");
    await fillFirst(page, ["input[name='city']", "input[autocomplete='address-level2']"], "Portland");
    await fillFirst(page, ["input[name='postalCode']", "input[autocomplete='postal-code']"], "97201");
    const cont = await firstVisible(page, ["button:has-text('Continue to shipping')", "button:has-text('Continue')"]);
    if (cont) await cont.click();
    await page.waitForLoadState("domcontentloaded");
  },

  async readCartTotalCents(page) {
    return moneyFrom(page, [".totals__total-value", "[data-cart-subtotal]", ".cart__total", ".total"]);
  },

  async readCheckoutTotals(page): Promise<CheckoutTotals> {
    const shippingText = await page.locator("text=/shipping/i").first().innerText().catch(() => "");
    const taxText = await page.locator("text=/tax/i").first().innerText().catch(() => "");
    const totalCents = await moneyFrom(page, [".payment-due__price", "[data-checkout-payment-due-target]", ".total-recap__final-price"]);
    return { shippingText, taxText, totalCents };
  },

  async payWithTestMethod(page, config: AuditConfig) {
    assertTestCard(config.testCard.number);
    const bogus = await firstVisible(page, [
      "text=/Bogus Gateway/i",
      "label:has-text('Bogus')",
      "#checkout_payment_gateway_bogus",
    ]);
    if (bogus) {
      await bogus.click();
    } else {
      await fillFirst(page, ["input[name='number']", "input[autocomplete='cc-number']", "#number"], config.testCard.number);
      await fillFirst(page, ["input[name='expiry']", "input[autocomplete='cc-exp']"], config.testCard.expiry);
      await fillFirst(page, ["input[name='verification_value']", "input[autocomplete='cc-csc']"], config.testCard.cvc);
    }
    await clickFirst(page, ["button:has-text('Pay now')", "button:has-text('Complete order')", "#continue_button"]);
  },

  async waitForConfirmation(page: Page) {
    await page.waitForSelector("text=/thank you|order confirmed|your order is confirmed/i", { timeout: 20_000 });
  },

  couponSupported() {
    return true;
  },
};
