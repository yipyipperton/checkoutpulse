import type { Page } from "playwright-core";
import { inconclusiveMessage } from "./classify.js";
import type { ScanPlatform } from "./types.js";

async function firstVisible(page: Page, selectors: string[], timeoutMs = 1800) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const selector of selectors) {
      const loc = page.locator(selector).first();
      if (await loc.isVisible().catch(() => false)) return loc;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  return undefined;
}

async function cartCount(page: Page): Promise<number | undefined> {
  const text = await page
    .locator("#cart-icon-bubble, .cart-count, [data-cart-count], [data-testid='cart-link'], a[href='/cart'], a[href*='/cart']")
    .first()
    .innerText({ timeout: 500 })
    .catch(() => "");
  const match = text.match(/(\d+)/);
  return match ? Number(match[1]) : undefined;
}

export async function selectVariant(page: Page, platform: ScanPlatform): Promise<void> {
  if (platform === "fixture") {
    const select = page.getByTestId("variant-select");
    if (await select.isVisible().catch(() => false)) {
      await select.selectOption("sand");
    }
    return;
  }
  const current = new URL(page.url());
  if (platform === "shopify" && current.searchParams.get("variant")) return;
  const select = await firstVisible(page, [
    "select[name='id']",
    "variant-selects select",
    "table.variations select",
    "select[name^='attribute_']",
    "form select",
    "select[name*='variant' i]",
  ]);
  if (!select) return;
  const tag = await select.evaluate((el) => el.tagName.toLowerCase());
  if (tag === "select") {
    const values = await select.locator("option").evaluateAll((opts) =>
      opts
        .filter((o) => !(o as HTMLOptionElement).disabled)
        .map((o) => (o as HTMLOptionElement).value)
        .filter((v) => v && v !== ""),
    );
    if (values[0]) await select.selectOption(values[0]);
    return;
  }
  await select.check().catch(() => undefined);
}

export async function clickAddToCart(page: Page, platform: ScanPlatform): Promise<void> {
  const selectors =
    platform === "fixture"
      ? ["[data-testid='add-to-cart']"]
      : [
          "button[name='add']",
          "button.single_add_to_cart_button",
          "[data-testid='add-to-cart']",
          "button:has-text('Add to cart')",
          "button:has-text('Add to bag')",
          "button:has-text('Add to basket')",
          "input[value*='Add to cart' i]",
        ];
  const button = await firstVisible(page, selectors, 2500);
  if (!button) throw new Error(inconclusiveMessage("Could not find an add-to-cart control."));
  const disabled = await button.isDisabled().catch(() => false);
  if (disabled) throw new Error("Add to cart is disabled on the product page.");
  const before = await page.evaluate(() => document.body?.innerHTML ?? "");
  const beforeUrl = page.url();
  const beforeCount = await cartCount(page);
  await button.click({ timeout: 2500 });
  const changed = await Promise.race([
    page.waitForURL((url) => url.toString() !== beforeUrl, { timeout: 3500 }).then(() => true).catch(() => false),
    page
      .waitForFunction((prev) => (document.body?.innerHTML ?? "") !== prev, before, { timeout: 3500 })
      .then(() => true)
      .catch(() => false),
  ]);
  const afterCount = await cartCount(page);
  const countUpdated = beforeCount !== undefined && afterCount !== undefined && afterCount > beforeCount;
  if (!changed && !countUpdated) {
    throw new Error("Add to cart looked like a dead button: no navigation, cart count, or DOM change.");
  }
  if (platform === "fixture") {
    const status = await page.locator("#product-status").innerText({ timeout: 800 }).catch(() => "");
    if (/could not|unavailable/i.test(status)) {
      throw new Error(`Add to cart failed: ${status}`);
    }
  }
  const pageError = await page.locator("[role='alert'], .errors, .product-form__error-message, .woocommerce-error").first().innerText({ timeout: 300 }).catch(() => "");
  if (pageError && /error|unavailable|sold out|could not/i.test(pageError)) {
    throw new Error(`Add to cart showed an error: ${pageError}`);
  }
}

export async function shopifyUiAddToCartReady(page: Page): Promise<boolean> {
  const button = await firstVisible(page, ["button[name='add']", "button:has-text('Add to cart')", "[data-testid='add-to-cart']"], 1500);
  if (!button) return false;
  return !(await button.isDisabled().catch(() => true));
}

function withSearch(path: string, page: Page): string {
  const current = new URL(page.url());
  const next = new URL(path, current.origin);
  if (current.search) next.search = current.search;
  return next.toString();
}

export async function shopifyCartItemCount(page: Page, origin: string): Promise<number | undefined> {
  try {
    const res = await page.request.get(new URL("/cart.js", origin).toString(), { timeout: 4000 });
    if (!res.ok()) return undefined;
    const data = (await res.json()) as { item_count?: number };
    return typeof data.item_count === "number" ? data.item_count : undefined;
  } catch {
    return undefined;
  }
}

export async function cartDrawerVisible(page: Page): Promise<boolean> {
  const drawer = page.locator(
    "cart-drawer, #CartDrawer, .cart-drawer, [data-cart-drawer], [id*='cart-drawer' i], [class*='cart-drawer' i]",
  );
  return drawer.first().isVisible().catch(() => false);
}

export async function openCart(
  page: Page,
  origin: string,
  platform: ScanPlatform,
  options: { cartJsAllowed?: boolean; cartPageAllowed?: boolean } = {},
): Promise<void> {
  if (platform === "fixture") {
    if (!/\/cart/.test(page.url())) {
      await page.goto(withSearch("/cart", page), { waitUntil: "domcontentloaded" });
    }
    await page.getByTestId("cart-root").waitFor({ state: "visible", timeout: 4000 });
    return;
  }

  if (platform === "shopify" && options.cartJsAllowed !== false) {
    const count = await shopifyCartItemCount(page, origin);
    if (count !== undefined && count > 0) return;
  }

  if (await cartDrawerVisible(page)) return;

  if (options.cartPageAllowed === false) {
    const count = await cartCount(page);
    if (count && count > 0) return;
    throw new Error(inconclusiveMessage("Cart page is disallowed by robots.txt and no cart count or drawer was visible."));
  }

  if (!/\/cart|\/bag|\/basket/i.test(page.url())) {
    const link = await firstVisible(page, ["a[href='/cart']", "a[href*='/cart']", "a:has-text('Cart')", "a:has-text('Bag')"]);
    if (link) await link.click({ timeout: 2500 }).catch(() => undefined);
    if (await cartDrawerVisible(page)) return;
    if (!/\/cart|\/bag|\/basket/i.test(page.url())) {
      await page.goto(new URL("/cart", origin).toString(), { waitUntil: "domcontentloaded", timeout: 8000 });
    }
  }
  await page.waitForLoadState("domcontentloaded");
}

export async function openCheckout(page: Page, origin: string, platform: ScanPlatform): Promise<void> {
  if (platform === "fixture") {
    const button = page.getByTestId("checkout-button");
    if (await button.isVisible().catch(() => false)) await button.click();
    else await page.goto(withSearch("/checkout", page), { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/checkout/, { timeout: 5000 });
    await page.getByTestId("checkout-form").waitFor({ state: "visible", timeout: 4000 });
    return;
  }
  const button = await firstVisible(page, [
    "button[name='checkout']",
    ".checkout-button",
    "a.checkout-button",
    "[data-testid='checkout-button']",
    "button:has-text('Check out')",
    "button:has-text('Checkout')",
    "a:has-text('Checkout')",
    "a:has-text('Check out')",
    "a[href*='/checkout']",
  ]);
  if (button) await button.click();
  else await page.goto(new URL("/checkout", origin).toString(), { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("domcontentloaded");
  const reached =
    /checkout/i.test(page.url()) ||
    (await page.locator("form[action*='checkout'], #checkout, .woocommerce-checkout, [data-testid='checkout-form']").count()) > 0;
  if (!reached) {
    throw new Error("Checkout page was not reached.");
  }
}

export async function checkoutLooksReached(page: Page): Promise<boolean> {
  if (/checkout/i.test(page.url())) return true;
  return (await page.locator("text=/contact|shipping|payment|checkout/i").count().catch(() => 0)) > 0;
}
