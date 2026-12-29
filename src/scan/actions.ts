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

async function addToCartEnabled(page: Page): Promise<boolean> {
  const button = await findAddToCartControl(page, "generic", 400);
  if (!button) return false;
  return !(await button.isDisabled().catch(() => true));
}

async function pickSizeOption(page: Page): Promise<boolean> {
  const picked = await page
    .evaluate(() => {
      const soldOut = /sold out|unavailable|out of stock|disabled/i;
      const sizeName = /^(xxs|xs|s|m|l|xl|xxl|xxxl|\d{1,2}(\.\d)?)$/i;
      const nodes = Array.from(
        document.querySelectorAll(
          "button, [role='radio'], [role='option'], label, input[type='radio'], [data-option], [data-testid*='size' i], [data-test*='size' i]",
        ),
      );
      for (const node of nodes) {
        const el = node as HTMLElement;
        const text = `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""} ${el.getAttribute("value") ?? ""}`.trim();
        const inSizeGroup = Boolean(el.closest("fieldset, [data-option*='size' i], [aria-label*='size' i], [class*='size' i]"));
        if (!inSizeGroup && !sizeName.test(text.split(/\s+/)[0] ?? "")) continue;
        if (soldOut.test(text) || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
        if (el.offsetParent === null && el.tagName !== "INPUT") continue;
        el.click();
        return true;
      }
      return false;
    })
    .catch(() => false);
  if (picked) await new Promise((resolve) => setTimeout(resolve, 250));
  return picked;
}

export async function selectVariant(page: Page, platform: ScanPlatform): Promise<void> {
  if (platform === "fixture") {
    const select = page.getByTestId("variant-select");
    if (await select.isVisible().catch(() => false)) {
      await select.selectOption("sand");
      return;
    }
    await pickSizeOption(page);
    return;
  }
  const current = new URL(page.url());
  if (platform === "shopify" && current.searchParams.get("variant") && (await addToCartEnabled(page))) return;
  const select = await firstVisible(page, [
    "select[name='id']",
    "variant-selects select",
    "table.variations select",
    "select[name^='attribute_']",
    "form select",
    "select[name*='variant' i]",
    "select[name*='size' i]",
  ]);
  if (select) {
    const tag = await select.evaluate((el) => el.tagName.toLowerCase());
    if (tag === "select") {
      const values = await select.locator("option").evaluateAll((opts) =>
        opts
          .filter((o) => !(o as HTMLOptionElement).disabled)
          .map((o) => (o as HTMLOptionElement).value)
          .filter((v) => v && v !== ""),
      );
      if (values[0]) await select.selectOption(values[0]);
    } else {
      await select.check().catch(() => undefined);
    }
  }
  if (!(await addToCartEnabled(page))) await pickSizeOption(page);
}

const ADD_TO_CART_SELECTORS = [
  "form[action*='/cart/add'] button[name='add']",
  "form[action*='/cart/add'] [name='add']",
  "form[action*='/cart/add'] button[type='submit']",
  "button[name='add']",
  "button.single_add_to_cart_button",
  "[data-testid='add-to-cart']",
  "button:has-text('Add to cart')",
  "button:has-text('Add to bag')",
  "button:has-text('Add to basket')",
  "input[value*='Add to cart' i]",
  "[name='add']",
  "form[action*='/cart/add'] [type='submit']",
  "form[action*='/cart/add'] button",
  "[data-testid*='add-to-cart' i]",
  "[data-testid*='addtocart' i]",
  "[data-testid*='add-to-bag' i]",
  "[data-test*='add-to-cart' i]",
  "[data-test*='add-to-bag' i]",
  "[aria-label*='Add to cart' i]",
  "[aria-label*='Add to bag' i]",
  "[aria-label*='Add to basket' i]",
  "[role='button']:has-text('Add to cart')",
  "[role='button']:has-text('Add to bag')",
  "input[value*='Add to bag' i]",
];

async function isActionableAddToCart(locator: ReturnType<Page["locator"]>): Promise<boolean> {
  if (!(await locator.isVisible().catch(() => false))) return false;
  if (await locator.isDisabled().catch(() => false)) return false;
  await locator.scrollIntoViewIfNeeded({ timeout: 400 }).catch(() => undefined);
  if (!(await locator.isVisible().catch(() => false))) return false;
  const box = await locator.boundingBox().catch(() => null);
  return Boolean(box && box.width >= 2 && box.height >= 2);
}

async function collectAddToCartCandidates(page: Page, platform: ScanPlatform) {
  const selectors = platform === "fixture" ? ["[data-testid='add-to-cart']", ...ADD_TO_CART_SELECTORS] : ADD_TO_CART_SELECTORS;
  const found: Array<ReturnType<Page["locator"]>> = [];
  const seen = new Set<string>();
  for (const selector of selectors) {
    const matches = page.locator(selector);
    const count = await matches.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const candidate = matches.nth(index);
      const key = await candidate
        .evaluate((el) => {
          const node = el as HTMLElement;
          return `${node.tagName}|${node.id}|${node.getAttribute("data-testid") ?? ""}|${node.textContent ?? ""}|${node.getBoundingClientRect().top}`;
        })
        .catch(() => `${selector}:${index}`);
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(candidate);
    }
  }
  const named = page.getByRole("button", { name: /add to (cart|bag|basket)/i });
  const namedCount = await named.count().catch(() => 0);
  for (let index = 0; index < namedCount; index += 1) found.push(named.nth(index));

  const inForm: Array<ReturnType<Page["locator"]>> = [];
  const rest: Array<ReturnType<Page["locator"]>> = [];
  for (const candidate of found) {
    if (!(await isActionableAddToCart(candidate))) continue;
    const inProductForm = await candidate
      .evaluate((el) => Boolean((el as HTMLElement).closest("form[action*='/cart/add'], form[action*='/cart']")))
      .catch(() => false);
    if (inProductForm) inForm.push(candidate);
    else rest.push(candidate);
  }
  const ranked = [...inForm, ...rest];
  if (ranked.length > 0) return ranked;
  const buyNow = page.getByRole("button", { name: /buy now|buy it now/i });
  const buyCount = await buyNow.count().catch(() => 0);
  for (let index = 0; index < buyCount; index += 1) {
    const candidate = buyNow.nth(index);
    if (await isActionableAddToCart(candidate)) ranked.push(candidate);
  }
  return ranked;
}

async function findAddToCartControl(page: Page, platform: ScanPlatform, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const candidates = await collectAddToCartCandidates(page, platform);
    if (candidates[0]) return candidates[0];
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  return undefined;
}

export async function clickAddToCart(page: Page, platform: ScanPlatform): Promise<void> {
  let candidates = await collectAddToCartCandidates(page, platform);
  if (candidates.length === 0) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    candidates = await collectAddToCartCandidates(page, platform);
  }
  if (candidates.length === 0) {
    await pickSizeOption(page);
    candidates = await collectAddToCartCandidates(page, platform);
  }
  if (candidates.length === 0) throw new Error(inconclusiveMessage("Could not find an add-to-cart control."));
  const before = await page.evaluate(() => document.body?.innerHTML ?? "");
  const beforeUrl = page.url();
  const beforeCount = await cartCount(page);
  let clicked = false;
  let lastError: unknown;
  for (const button of candidates) {
    try {
      await button.click({ timeout: 1200 });
      clicked = true;
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!clicked) {
    const detail = lastError instanceof Error ? lastError.message : "No add-to-cart candidate was clickable.";
    throw new Error(inconclusiveMessage(detail));
  }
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
  const button = await findAddToCartControl(page, "shopify", 1500);
  if (!button) return false;
  if (await button.isDisabled().catch(() => true)) {
    await pickSizeOption(page);
    const again = await findAddToCartControl(page, "shopify", 1000);
    return Boolean(again) && !(await again!.isDisabled().catch(() => true));
  }
  return true;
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
