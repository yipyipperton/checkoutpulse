import type { Page } from "playwright-core";
import { inconclusiveMessage } from "./classify.js";
import { consentBannerVisible, dismissConsent } from "./consent.js";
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
      const soldOut = /sold out|unavailable|out of stock|out-of-stock|disabled/i;
      const sizeName = /^(xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|\d{1,2}(\.\d)?)$/i;
      const nodes = Array.from(
        document.querySelectorAll(
          "label, button, [role='radio'], [role='option'], [data-option], [data-testid*='size' i], [data-test*='size' i], input[type='radio']",
        ),
      );
      for (const node of nodes) {
        const el = node as HTMLElement;
        if (el.tagName === "INPUT") continue;
        const text = `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""} ${el.getAttribute("value") ?? ""}`.replace(/\s+/g, " ").trim();
        const className = `${el.className ?? ""} ${el.parentElement?.className ?? ""}`;
        const inSizeGroup = Boolean(el.closest("fieldset, [data-option*='size' i], [aria-label*='size' i], [class*='size' i]"));
        const sizeToken = text.split(/\s+/)[0] ?? "";
        if (!inSizeGroup && !sizeName.test(sizeToken)) continue;
        if (!sizeName.test(sizeToken) && !/size/i.test(el.getAttribute("data-testid") ?? "")) continue;
        if (soldOut.test(text) || soldOut.test(className) || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
        if (el.offsetParent === null) continue;
        el.click();
        return true;
      }
      return false;
    })
    .catch(() => false);
  if (picked) await new Promise((resolve) => setTimeout(resolve, 250));
  return picked;
}

export async function variantLooksSelected(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const add = document.querySelector("button[name='add'], [data-testid='add-to-cart'], form[data-testid='product-form'] button[type='submit']");
      const addText = add?.textContent ?? "";
      if (/select a size/i.test(addText)) return false;
      const select = document.querySelector("select[name='id'], select[name='variant'], [data-testid='variant-select']") as HTMLSelectElement | null;
      if (select) return Boolean(select.value);
      const hidden = document.querySelector("input[name='id'], input[name='variant'], form[data-testid='product-form'] input[type='hidden']") as HTMLInputElement | null;
      if (hidden) {
        if (hidden.value) return true;
        if (document.querySelector("[data-size], fieldset.size-options, [aria-label*='size' i]")) return false;
      }
      if (document.querySelector("[aria-pressed='true'], [aria-checked='true'], input[type='radio']:checked")) return true;
      if (document.querySelector("label[class*='selected' i], label[class*='active' i], [data-testid*='size' i][aria-checked='true']")) return true;
      if (/[?&]variant=\d+/.test(location.search)) return true;
      const addReady = add && !/select a size/i.test(addText) && !(add as HTMLButtonElement).disabled;
      if (addReady && document.querySelector("fieldset input[type='radio']:checked, fieldset label[aria-checked='true']")) return true;
      const needsSize = /select a size|please select a size/i.test(document.body?.innerText ?? "");
      return !needsSize;
    })
    .catch(() => false);
}

export async function selectVariant(page: Page, platform: ScanPlatform): Promise<void> {
  await dismissConsent(page);
  if (platform === "fixture") {
    const select = page.getByTestId("variant-select");
    if (await select.isVisible().catch(() => false)) {
      await select.selectOption("sand");
    } else {
      await pickSizeOption(page);
    }
  } else {
    const current = new URL(page.url());
    if (!(platform === "shopify" && current.searchParams.get("variant") && (await addToCartEnabled(page)))) {
      const select = await firstVisible(page, [
        "form[data-testid='product-form'] select",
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
      if (!(await variantLooksSelected(page))) await pickSizeOption(page);
    }
  }
  if (!(await variantLooksSelected(page))) {
    throw new Error(inconclusiveMessage("A size or variant is still unselected."));
  }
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
      .evaluate((el) =>
        Boolean(
          (el as HTMLElement).closest(
            "form[action*='/cart/add'], form[action*='/cart'], form[data-testid='product-form'], form#product-form",
          ),
        ),
      )
      .catch(() => false);
    if (inProductForm) inForm.push(candidate);
    else rest.push(candidate);
  }
  const ranked = inForm.length > 0 ? inForm : rest;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isAbortedNavigation(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /ERR_ABORTED/i.test(message);
}

export async function gotoWithAbortRetry(page: Page, url: string, timeoutMs: number): Promise<void> {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  } catch (err) {
    if (!isAbortedNavigation(err)) throw err;
    await sleep(450);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  }
}

async function clickControl(page: Page, button: ReturnType<Page["locator"]>): Promise<void> {
  await dismissConsent(page);
  await button.scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => undefined);
  try {
    await button.click({ timeout: 1500 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/intercepts pointer events/i.test(message)) throw err;
    await dismissConsent(page);
    await button.scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => undefined);
    await button.click({ timeout: 1500 });
  }
  if (await consentBannerVisible(page)) {
    await dismissConsent(page);
  }
}

async function fixtureCartCount(page: Page): Promise<number | undefined> {
  try {
    const res = await page.request.get(new URL("/api/cart", page.url()).toString(), { timeout: 3000 });
    if (!res.ok()) return undefined;
    const data = (await res.json()) as { items?: unknown[] };
    return Array.isArray(data.items) ? data.items.length : undefined;
  } catch {
    return undefined;
  }
}

async function drawerHasLineItem(page: Page): Promise<boolean> {
  const drawer = page.locator(
    "cart-drawer, #CartDrawer, .cart-drawer, [data-cart-drawer], [id*='cart-drawer' i], [class*='cart-drawer' i], [data-testid='cart-notification']",
  );
  if (!(await drawer.first().isVisible().catch(() => false))) return false;
  const text = await drawer.first().innerText().catch(() => "");
  return Boolean(text) && !/your cart is empty|cart is empty/i.test(text) && /qty|quantity|remove|item|mug|×|x\s*\d/i.test(text);
}

async function addLooksLoading(page: Page): Promise<boolean> {
  const buttonText = await page
    .locator("form[data-testid='product-form'] button[type='submit'], form#product-form button[type='submit'], button[name='add'], [data-testid='add-to-cart']")
    .first()
    .innerText({ timeout: 300 })
    .catch(() => "");
  const status = await page.locator("#product-status, [role='status']").first().innerText({ timeout: 200 }).catch(() => "");
  return /adding/i.test(buttonText) || /adding/i.test(status);
}

async function cartHasItems(page: Page, platform: ScanPlatform, beforeCount: number | undefined): Promise<boolean> {
  const afterCount = await cartCount(page);
  if (beforeCount !== undefined && afterCount !== undefined && afterCount > beforeCount) return true;
  if (afterCount !== undefined && afterCount > 0 && (beforeCount === undefined || beforeCount === 0)) return true;
  if (platform === "fixture") {
    const fixtureCount = await fixtureCartCount(page);
    if (fixtureCount !== undefined && fixtureCount > 0) return true;
  }
  const apiCount = await shopifyCartItemCount(page, new URL(page.url()).origin);
  if (apiCount !== undefined && apiCount > 0) return true;
  if (await drawerHasLineItem(page)) return true;
  if (/\/cart|\/bag|\/basket/i.test(page.url())) {
    const lines = await page.locator("[data-testid='cart-line'], .cart-item, .cart__item, tr.cart-item").count().catch(() => 0);
    if (lines > 0) return true;
  }
  return false;
}

async function waitForAddEvidence(page: Page, platform: ScanPlatform, beforeCount: number | undefined): Promise<"added" | "failed" | "loading"> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (platform === "fixture") {
      const status = await page.locator("#product-status").innerText({ timeout: 200 }).catch(() => "");
      if (/could not|unavailable/i.test(status)) return "failed";
    }
    if (await cartHasItems(page, platform, beforeCount)) return "added";
    await sleep(200);
  }
  if (await cartHasItems(page, platform, beforeCount) && !(await addLooksLoading(page))) return "added";
  if (await addLooksLoading(page)) return "loading";
  return "failed";
}

export async function clickAddToCart(page: Page, platform: ScanPlatform): Promise<void> {
  await dismissConsent(page);
  let candidates = await collectAddToCartCandidates(page, platform);
  if (candidates.length === 0) {
    await sleep(400);
    candidates = await collectAddToCartCandidates(page, platform);
  }
  if (candidates.length === 0) {
    await pickSizeOption(page);
    candidates = await collectAddToCartCandidates(page, platform);
  }
  if (candidates.length === 0) throw new Error(inconclusiveMessage("Could not find an add-to-cart control."));
  const beforeCount = await cartCount(page);
  let clicked = false;
  let lastError: unknown;
  for (const button of candidates) {
    try {
      await clickControl(page, button);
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
  const bannerAfterClick = await consentBannerVisible(page);
  if (bannerAfterClick) await dismissConsent(page);
  if (bannerAfterClick || !(await cartHasItems(page, platform, beforeCount))) {
    await dismissConsent(page);
    const evidenceDeadline = Date.now() + 800;
    while (Date.now() < evidenceDeadline && !(await cartHasItems(page, platform, beforeCount))) {
      if (await consentBannerVisible(page)) await dismissConsent(page);
      await sleep(100);
    }
    if (!(await cartHasItems(page, platform, beforeCount))) {
      await dismissConsent(page);
      const retry = candidates[0];
      if (retry) await clickControl(page, retry);
    }
  }
  const evidence = await waitForAddEvidence(page, platform, beforeCount);
  if (evidence === "loading") {
    throw new Error("Add to cart stayed in a loading state and the cart stayed empty.");
  }
  if (evidence !== "added") {
    const status = platform === "fixture" ? await page.locator("#product-status").innerText({ timeout: 400 }).catch(() => "") : "";
    throw new Error(status ? `Add to cart failed: ${status}` : "Add to cart failed: the cart stayed empty.");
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
    const cartJs = new URL("/cart.js", origin);
    if (/^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(origin).hostname)) {
      cartJs.search = new URL(page.url()).search;
    }
    const res = await page.request.get(cartJs.toString(), { timeout: 4000 });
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

export async function cartDomHasItems(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const text = document.body?.innerText ?? "";
      if (/your cart is empty|cart is empty/i.test(text) && !document.querySelector("[data-testid='cart-line'], .cart-item, .cart__item")) {
        return false;
      }
      const lines = document.querySelectorAll(
        "[data-testid='cart-line'], .cart-item, .cart__item, tr.cart-item, [data-cart-item], cart-items .cart-item, .cart__items .cart-item, .line-item, [class*='line-item'], form[action*='/cart'] tr, form[action*='/cart'] .cart-item, #cart .cart-item, cart-items [id^='CartItem']",
      );
      if (lines.length > 0) return true;
      const cartForm = document.querySelector("form[action*='/cart'], cart-items, .cart__items, #cart");
      if (cartForm && /qty|quantity|remove/i.test(cartForm.textContent ?? "") && !/cart is empty/i.test(cartForm.textContent ?? "")) return true;
      return /\/cart|\/bag|\/basket/i.test(location.pathname) && /qty|quantity|remove/i.test(text) && !/cart is empty/i.test(text);
    })
    .catch(() => false);
}

export async function openCart(
  page: Page,
  origin: string,
  platform: ScanPlatform,
  options: { cartJsAllowed?: boolean; cartPageAllowed?: boolean } = {},
): Promise<void> {
  if (platform === "fixture") {
    if (!/\/cart/.test(page.url())) {
      const navigation = gotoWithAbortRetry(page, withSearch("/cart", page), 8000).catch(() => undefined);
      const visible = page.getByTestId("cart-line").waitFor({ state: "attached", timeout: 8000 }).catch(() => undefined);
      await Promise.race([navigation, visible]);
    }
    const cartJsCount = await shopifyCartItemCount(page, new URL(page.url()).origin);
    if (cartJsCount !== undefined && cartJsCount > 0) return;
    const lineVisible = await page.getByTestId("cart-line").waitFor({ state: "attached", timeout: 2500 }).then(() => true).catch(() => false);
    if (!lineVisible) {
      await page
        .waitForFunction(
          () =>
            document.querySelectorAll("[data-testid='cart-line'], .cart-item, .cart__item, tr.cart-item, [data-cart-item], .line-item, cart-items .cart-item, form[action*='/cart'] .cart-item, form[action*='/cart'] tr").length > 0,
          undefined,
          { timeout: 2500 },
        )
        .catch(() => undefined);
    }
    if ((await cartDomHasItems(page)) || lineVisible) return;
    throw new Error(inconclusiveMessage("The cart page did not show line items."));
  }

  let confirmedCount: number | undefined;
  if (options.cartJsAllowed !== false) {
    confirmedCount = await shopifyCartItemCount(page, origin);
  }
  if ((await cartDrawerVisible(page)) && (await cartDomHasItems(page) || (confirmedCount !== undefined && confirmedCount > 0))) {
    return;
  }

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
      const cartUrl = new URL("/cart", origin).toString();
      const navigation = gotoWithAbortRetry(page, cartUrl, 8000).then(() => "navigated" as const).catch(() => "timeout" as const);
      const itemsVisible = page
        .waitForFunction(
          () =>
            document.querySelectorAll("[data-testid='cart-line'], .cart-item, .cart__item, tr.cart-item, [data-cart-item], .line-item, cart-items .cart-item, form[action*='/cart'] tr").length > 0,
          undefined,
          { timeout: 8000 },
        )
        .then(() => "items" as const)
        .catch(() => "timeout" as const);
      await Promise.race([navigation, itemsVisible]);
    }
  }
  if (await cartDomHasItems(page)) return;
  await page.waitForLoadState("domcontentloaded", { timeout: 1500 }).catch(() => undefined);
  if (await cartDomHasItems(page)) return;
  if (confirmedCount !== undefined && confirmedCount > 0) return;
  throw new Error(inconclusiveMessage("The cart page did not show line items."));
}

export async function openCheckout(page: Page, origin: string, platform: ScanPlatform): Promise<void> {
  if (platform === "fixture") {
    const button = page.getByTestId("checkout-button");
    if (await button.isVisible().catch(() => false)) await button.click();
    else await gotoWithAbortRetry(page, withSearch("/checkout", page), 8000);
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
  else await gotoWithAbortRetry(page, new URL("/checkout", origin).toString(), 8000);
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
