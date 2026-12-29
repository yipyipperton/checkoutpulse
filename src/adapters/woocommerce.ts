import type { AuditConfig } from "../types.js";
import { assertTestCard } from "../safety/payment.js";
import { clickFirst, fillFirst, firstVisible, moneyFrom, preserveQuery } from "./helpers.js";
import type { CheckoutTotals, StoreAdapter } from "./types.js";

/**
 * WooCommerce adapter for classic checkout, Stripe test mode, or Cash on delivery.
 * Live WooCommerce stores were not exercised in this repository's automated tests.
 */
export const woocommerceAdapter: StoreAdapter = {
  id: "woocommerce",
  label: "WooCommerce",

  async detect(page, url) {
    if (url.pathname.includes("woocommerce") || url.searchParams.has("wc-ajax")) return true;
    return page.evaluate(() => {
      return Boolean(
        document.querySelector("body.woocommerce, body.woocommerce-page, link[href*='woocommerce'], script[src*='woocommerce']"),
      );
    }).catch(() => false);
  },

  productUrl(config, target) {
    if (config.productPath) return preserveQuery(target, config.productPath);
    return target.toString();
  },

  async selectVariant(page) {
    const select = await firstVisible(page, ["table.variations select", "select[name^='attribute_']"]);
    if (!select) return "default";
    const values = await select.locator("option").evaluateAll((opts) =>
      opts.map((o) => (o as HTMLOptionElement).value).filter(Boolean),
    );
    if (values[0]) await select.selectOption(values[0]);
    return values[0] ?? "default";
  },

  async addToCart(page) {
    await clickFirst(page, [
      "button.single_add_to_cart_button",
      "button[name='add-to-cart']",
      "button:has-text('Add to cart')",
    ]);
    await page.waitForLoadState("domcontentloaded");
  },

  async openCart(page, target) {
    if (!/cart/.test(page.url())) {
      await page.goto(new URL("/cart", target.origin).toString(), { waitUntil: "domcontentloaded" });
    }
    await page.waitForSelector(".woocommerce-cart-form, .cart, .shop_table", { timeout: 10_000 });
  },

  async applyCoupon(page, code) {
    const filled = await fillFirst(page, ["#coupon_code", "input[name='coupon_code']"], code);
    if (!filled) throw new Error("WooCommerce coupon field was not found.");
    await clickFirst(page, ["button[name='apply_coupon']", "button:has-text('Apply coupon')"]);
    await page.waitForLoadState("domcontentloaded");
  },

  async startCheckout(page) {
    await clickFirst(page, [".checkout-button", "a.checkout-button", "a:has-text('Proceed to checkout')"]);
    await page.waitForURL(/checkout/, { timeout: 15_000 });
  },

  async fillContactAndShipping(page) {
    await fillFirst(page, ["#billing_email", "input[name='billing_email']"], "buyer@example.test");
    await fillFirst(page, ["#billing_first_name"], "CheckoutPulse");
    await fillFirst(page, ["#billing_last_name"], "Tester");
    await fillFirst(page, ["#billing_address_1"], "100 Market Street");
    await fillFirst(page, ["#billing_city"], "Portland");
    await fillFirst(page, ["#billing_postcode"], "97201");
    await fillFirst(page, ["#billing_phone"], "5035550100");
    const country = await firstVisible(page, ["#billing_country"]);
    if (country) await country.selectOption("US").catch(() => undefined);
    await page.waitForLoadState("networkidle").catch(() => undefined);
  },

  async readCartTotalCents(page) {
    return moneyFrom(page, [".order-total .amount", ".cart-subtotal .amount", ".shop_table .amount"]);
  },

  async readCheckoutTotals(page): Promise<CheckoutTotals> {
    const shippingText = await page.locator("#shipping_method, .woocommerce-shipping-totals").innerText().catch(() => "");
    const taxText = await page.locator(".tax-total, .tax-rate").innerText().catch(() => "");
    const totalCents = await moneyFrom(page, [".order-total .amount", ".order-total"]);
    return { shippingText, taxText, totalCents };
  },

  async payWithTestMethod(page, config: AuditConfig) {
    const cod = await firstVisible(page, ["#payment_method_cod", "label:has-text('Cash on delivery')"]);
    if (cod) {
      await cod.click();
    } else {
      assertTestCard(config.testCard.number);
      const stripeFrame = page.frameLocator("iframe[name*='stripe'], iframe[src*='stripe']").first();
      const card = stripeFrame.locator("input[name='cardnumber'], input[name='cardNumber']");
      if (await card.count().catch(() => 0)) {
        await card.fill(config.testCard.number);
        await stripeFrame.locator("input[name='exp-date'], input[name='expDate']").fill(config.testCard.expiry);
        await stripeFrame.locator("input[name='cvc']").fill(config.testCard.cvc);
      } else {
        await fillFirst(page, ["#stripe-card-element input", "input[name='cardnumber']"], config.testCard.number);
      }
    }
    await clickFirst(page, ["#place_order", "button:has-text('Place order')"]);
  },

  async waitForConfirmation(page) {
    await page.waitForSelector("text=/order received|thank you|order confirmed/i", { timeout: 20_000 });
  },

  couponSupported() {
    return true;
  },
};
