import type { Page } from "playwright-core";
import { detectCaptcha, mainDocumentStatusOf, rememberMainDocumentStatus } from "../safety/captcha.js";
import { inconclusiveMessage, plainStepError } from "./classify.js";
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

const cartEvidence = new WeakMap<Page, number>();
const sizePicked = new WeakSet<Page>();
const cartAddOk = new WeakSet<Page>();
const cartWatchers = new WeakSet<Page>();
const productTitles = new WeakMap<Page, string>();

export function rememberCartEvidence(page: Page, count: number): void {
  if (count > 0) cartEvidence.set(page, count);
}

export function recalledCartEvidence(page: Page): number | undefined {
  return cartEvidence.get(page);
}

async function cartCount(page: Page): Promise<number | undefined> {
  const counted = await page
    .evaluate(() => {
      const header = document.querySelector("header, [role='banner'], nav, .top") ?? document.body;
      const nodes = Array.from(
        header.querySelectorAll(
          "#cart-icon-bubble, .cart-count, .cart-count-bubble, [data-cart-count], [data-testid='cart-link'], a[href='/cart'], a[href*='/cart'], a[href*='/bag'], [aria-label*='cart' i], [aria-label*='bag' i], [class*='cart-count' i], [id*='cart-count' i]",
        ),
      );
      for (const node of nodes) {
        const text = `${node.textContent ?? ""} ${node.getAttribute("aria-label") ?? ""} ${node.getAttribute("data-cart-count") ?? ""}`;
        const match = text.match(/(\d+)/);
        if (match) return Number(match[1]);
      }
      return undefined;
    })
    .catch(() => undefined);
  if (typeof counted === "number") return counted;
  const text = await page
    .locator("#cart-icon-bubble, .cart-count, .cart-count-bubble, [data-cart-count], [data-testid='cart-link'], a[href='/cart'], a[href*='/cart']")
    .first()
    .innerText({ timeout: 500 })
    .catch(() => "");
  const match = text.match(/(\d+)/);
  return match ? Number(match[1]) : undefined;
}

export function watchCartAddResponses(page: Page): void {
  if (cartWatchers.has(page)) return;
  cartWatchers.add(page);
  page.on("response", (res) => {
    const status = res.status();
    if (status < 200 || status >= 300) return;
    const request = res.request();
    const url = res.url();
    const post = request.postData() ?? "";
    const method = request.method();
    let path = url;
    try {
      path = new URL(url).pathname;
    } catch {
      path = url;
    }
    const cartAdd =
      /\/cart\/add/i.test(path) ||
      /\/api\/cart/i.test(path) ||
      (/\/cart\/?$/i.test(path) && method === "POST") ||
      /cartLinesAdd|addToCart/i.test(`${url} ${post}`);
    if (cartAdd) cartAddOk.add(page);
  });
}

export async function pdpLooksPurchasable(page: Page): Promise<{ ok: boolean; reason?: string }> {
  const status = mainDocumentStatusOf(page);
  if (status === 404 || status === 410) return { ok: false, reason: `The product page returned HTTP ${status}.` };
  const verdict = await page
    .evaluate(() => {
      const text = `${document.title} ${document.body?.innerText ?? ""}`;
      if (/no longer available|this product is no longer available|product not found|page not found/i.test(text)) {
        return { ok: false, reason: "This product is no longer available." };
      }
      const add = Array.from(document.querySelectorAll("button, [role='button'], input[type='submit']")).find((node) =>
        /add to (cart|bag|basket)/i.test(`${node.textContent ?? ""} ${(node as HTMLInputElement).value ?? ""} ${node.getAttribute("aria-label") ?? ""}`),
      ) as HTMLButtonElement | undefined;
      const soldOut = /sold out|unavailable/i.test(add?.textContent ?? "") || Boolean(add?.disabled && /sold out|unavailable/i.test(text));
      if (soldOut) return { ok: false, reason: "The product is sold out or unavailable." };
      if (add && add.disabled && /select a size|choose/i.test(add.textContent ?? "")) return { ok: true };
      if (add && !add.disabled) return { ok: true };
      if (document.querySelector("form[action*='/cart/add'], form[data-testid='product-form'], form#product-form")) return { ok: true };
      return { ok: false, reason: "The product page did not show an enabled add button." };
    })
    .catch(() => ({ ok: false, reason: "The product page could not be checked." }));
  return verdict;
}

export async function pdpDomReady(page: Page): Promise<boolean> {
  const status = mainDocumentStatusOf(page);
  if (status === 404 || status === 410) return false;
  return page
    .evaluate(() => {
      const title = (document.querySelector("h1")?.textContent || document.title || "").replace(/\s+/g, " ").trim();
      if (title.length < 2) return false;
      const text = `${document.title} ${document.body?.innerText ?? ""}`;
      if (/no longer available|this product is no longer available|product not found|page not found/i.test(text)) return false;
      const price = /\$\s*\d|\d+[.,]\d{2}/.test(text);
      const add = Array.from(document.querySelectorAll("button, [role='button'], input[type='submit']")).some((node) =>
        /add to (cart|bag|basket)/i.test(`${node.textContent ?? ""} ${(node as HTMLInputElement).value ?? ""} ${node.getAttribute("aria-label") ?? ""}`),
      );
      return price || add;
    })
    .catch(() => false);
}

export async function productPageReached(page: Page): Promise<boolean> {
  if (await detectCaptcha(page)) return false;
  return page
    .evaluate(() => {
      const haystack = `${document.title} ${document.body?.innerText ?? ""}`;
      if (/verifying your browser|security checkpoint|just a moment|attention required|access denied/i.test(haystack)) return false;
      const pathOk = /\/products\/|\/product\//i.test(location.pathname);
      const form = document.querySelector("form[action*='/cart/add'], form[data-testid='product-form'], form#product-form, form[action*='/cart']");
      const add = Array.from(document.querySelectorAll("button, [role='button'], input[type='submit']")).some((node) =>
        /add to (cart|bag|basket)/i.test(`${node.textContent ?? ""} ${(node as HTMLInputElement).value ?? ""} ${node.getAttribute("aria-label") ?? ""}`),
      );
      return Boolean((pathOk || form || add) && (form || add || document.querySelector("h1")));
    })
    .catch(() => false);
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
      const preferred = Array.from(document.querySelectorAll("[data-testid^='pdp-size-'][data-testid$='-select'], [data-testid*='pdp-size-']"));
      const nodes = [
        ...preferred,
        ...Array.from(
          document.querySelectorAll(
            "label, button, [role='radio'], [role='option'], [data-option], [data-testid*='size' i], [data-test*='size' i], input[type='radio']",
          ),
        ),
      ];
      const seen = new Set<Element>();
      for (const node of nodes) {
        if (seen.has(node)) continue;
        seen.add(node);
        const el = node as HTMLElement;
        if (el.tagName === "INPUT") continue;
        const text = `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""} ${el.getAttribute("value") ?? ""}`.replace(/\s+/g, " ").trim();
        const className = `${el.className ?? ""} ${el.parentElement?.className ?? ""}`;
        const testid = el.getAttribute("data-testid") ?? "";
        const inSizeGroup = Boolean(el.closest("fieldset, [data-option*='size' i], [aria-label*='size' i], [class*='size' i]"));
        const sizeToken = text.split(/\s+/)[0] ?? "";
        const pdpSize = /^pdp-size-/i.test(testid);
        if (!pdpSize && !inSizeGroup && !sizeName.test(sizeToken)) continue;
        if (!pdpSize && !sizeName.test(sizeToken) && !/size/i.test(testid)) continue;
        if (/size-guide|sizeguide|recommender/i.test(testid)) continue;
        if (soldOut.test(text) || soldOut.test(className) || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
        if (el.offsetParent === null) continue;
        el.scrollIntoView({ block: "center", inline: "nearest" });
        el.click();
        return true;
      }
      return false;
    })
    .catch(() => false);
  if (picked) {
    sizePicked.add(page);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return picked;
}

async function selectAllOptionGroups(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      const soldOut = /sold out|unavailable|out of stock|disabled/i;
      const groups = Array.from(document.querySelectorAll("fieldset, [data-option], variant-radios fieldset, .product-form__input"));
      for (const group of groups) {
        const already = group.querySelector("input:checked, [aria-checked='true'], [aria-pressed='true'], [class*='selected' i], option:checked");
        if (already && ((already as HTMLInputElement).value || already.textContent)) continue;
        const choice = Array.from(group.querySelectorAll("label, button, [role='radio'], [role='option'], input[type='radio']")).find((node) => {
          const el = node as HTMLElement;
          const text = `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`;
          if (soldOut.test(text) || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return false;
          return el.offsetParent !== null || el.tagName === "INPUT";
        }) as HTMLElement | undefined;
        if (!choice) continue;
        if (choice.tagName === "INPUT") (choice as HTMLInputElement).click();
        else choice.click();
      }
      for (const select of Array.from(document.querySelectorAll("form select, select[name='id'], select[name*='option' i], select[name*='size' i]"))) {
        const el = select as HTMLSelectElement;
        if (el.value) continue;
        const option = Array.from(el.options).find((item) => item.value && !item.disabled);
        if (option) el.value = option.value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    })
    .catch(() => undefined);
  await pickSizeOption(page);
}

export async function variantLooksSelected(page: Page): Promise<boolean> {
  const selected = await page
    .evaluate(() => {
      const add = document.querySelector(
        "button[name='add'], [data-testid='add-to-cart'], [data-testid='pdp-addToBag-submit'], [data-testid='pdp-atc-button'], form[data-testid='product-form'] button[type='submit']",
      );
      const addText = add?.textContent ?? "";
      if (/select a size|select a|choose a/i.test(addText)) return false;
      const groups = Array.from(document.querySelectorAll("fieldset, .product-form__input, [data-option]")).filter((group) => {
        const text = `${(group as HTMLElement).innerText ?? ""}`;
        return /size|color|colour|finish|length|width|option/i.test(text) || group.querySelector("input[type='radio'], select, [role='radio']");
      });
      if (groups.length > 0) {
        const incomplete = groups.some((group) => {
          const checked = group.querySelector("input[type='radio']:checked, input[type='checkbox']:checked, [aria-checked='true'], [aria-pressed='true'], [class*='selected' i], select");
          if (!checked) {
            const hasControl = group.querySelector("input[type='radio'], input[type='checkbox'], select, [role='radio'], [role='option']");
            if (hasControl) return true;
            const hidden = document.querySelector("#variant, input[name='id'], input[name='variant']") as HTMLInputElement | null;
            return !(hidden && hidden.value);
          }
          if (checked instanceof HTMLSelectElement) return !checked.value;
          return false;
        });
        if (incomplete) return false;
        const selectable = groups.filter((group) => group.querySelector("input[type='radio'], input[type='checkbox'], select, [role='radio'], [role='option']"));
        if (selectable.length > 0) {
          return selectable.every((group) => {
            const checked = group.querySelector("input[type='radio']:checked, input[type='checkbox']:checked, [aria-checked='true'], [aria-pressed='true'], [class*='selected' i]");
            if (checked) return true;
            const select = group.querySelector("select") as HTMLSelectElement | null;
            return Boolean(select?.value);
          });
        }
        return true;
      }
      const sizeChosen = Boolean(
        document.querySelector(
          "fieldset input[type='radio']:checked, fieldset input[type='checkbox']:checked, [data-testid^='pdp-size-'][aria-checked='true'], [data-testid^='pdp-size-'][aria-pressed='true'], [data-testid*='size'][class*='selected' i], [data-testid*='size'][class*='active' i], label[class*='selected' i], label[class*='active' i], [aria-pressed='true'], [aria-checked='true'], input[type='radio']:checked",
        ),
      );
      if (sizeChosen) return true;
      const select = document.querySelector("select[name='id'], select[name='variant'], [data-testid='variant-select']") as HTMLSelectElement | null;
      if (select) return Boolean(select.value);
      const hidden = document.querySelector("input[name='id'], input[name='variant'], form[data-testid='product-form'] input[type='hidden']") as HTMLInputElement | null;
      if (hidden?.value) return true;
      if (/[?&]variant=\d+/.test(location.search)) return true;
      const addReady = Boolean(add && !/select a size/i.test(addText) && !(add as HTMLButtonElement).disabled);
      if (addReady && document.querySelector("fieldset, [data-testid^='pdp-size-']")) return false;
      const needsSize = /select a size|please select a size/i.test(document.body?.innerText ?? "");
      if (needsSize) return false;
      return true;
    })
    .catch(() => false);
  if (selected) return true;
  if (!sizePicked.has(page)) return false;
  const addText = await page
    .locator("button[name='add'], [data-testid='add-to-cart'], [data-testid='pdp-addToBag-submit'], [data-testid='pdp-atc-button'], form[data-testid='product-form'] button[type='submit']")
    .first()
    .innerText({ timeout: 400 })
    .catch(() => "");
  return !/select a size/i.test(addText);
}

export async function selectVariant(page: Page, platform: ScanPlatform): Promise<void> {
  await dismissConsent(page);
  if (!(await productPageReached(page))) {
    throw new Error(inconclusiveMessage("A product page was not reached, so a variant could not be selected."));
  }
  await selectAllOptionGroups(page);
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
    const placement = await candidate
      .evaluate((el) => {
        const node = el as HTMLElement;
        const inProductForm = Boolean(
          node.closest("form[action*='/cart/add'], form[action*='/cart'], form[data-testid='product-form'], form#product-form"),
        );
        const inRecommendation = Boolean(
          node.closest(
            "[class*='recommend' i], [class*='related' i], [class*='quick-view' i], [class*='quickview' i], [data-testid*='quick' i], [data-testid*='recommend' i], aside.recommendations",
          ),
        );
        return { inProductForm, inRecommendation };
      })
      .catch(() => ({ inProductForm: false, inRecommendation: false }));
    if (placement.inRecommendation && !placement.inProductForm) continue;
    if (placement.inProductForm) inForm.push(candidate);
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
  const go = async () => {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    if (response) rememberMainDocumentStatus(page, response.status());
  };
  try {
    await go();
  } catch (err) {
    if (!isAbortedNavigation(err)) throw err;
    await sleep(450);
    await go();
  }
}

async function clickControl(page: Page, button: ReturnType<Page["locator"]>): Promise<void> {
  await dismissConsent(page);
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

const DRAWER_SELECTOR =
  "cart-drawer, #CartDrawer, .cart-drawer, [data-cart-drawer], [id*='cart-drawer' i], [class*='cart-drawer' i], [data-testid='cart-notification'], [class*='bag-drawer' i], [class*='mini-bag' i], [data-testid*='bag-drawer' i], [data-testid='bag-drawer']";

async function drawerHasLineItem(page: Page): Promise<boolean> {
  const title = productTitles.get(page) ?? (await page.locator("h1").first().innerText({ timeout: 300 }).catch(() => ""));
  return page
    .evaluate(
      ({ productTitle }) => {
        const visible = (el: HTMLElement) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width >= 40 && rect.height >= 40 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity || "1") > 0;
        };
        const looksReal = (text: string) => {
          const cleaned = text.replace(/\s+/g, " ").trim();
          if (cleaned.length < 4) return false;
          if (/there are currently no items|no items in (?:the|your) (?:cart|bag)|your cart is empty|cart is empty|cart is currently empty|your bag is empty|bag is empty|\b0 items\b/i.test(cleaned)) return false;
          const hasQty = /qty|quantity|remove|×|x\s*\d/i.test(cleaned);
          const hasPrice = /\$\s*\d|\d+\.\d{2}/.test(cleaned);
          const title = (productTitle || "").replace(/\s+/g, " ").trim();
          const leftover = cleaned.replace(/qty|quantity|remove|\$|\d|[.,]/gi, "").trim();
          const hasTitle = title.length >= 3 ? cleaned.toLowerCase().includes(title.toLowerCase()) : leftover.length >= 3;
          return (hasTitle && (hasQty || hasPrice)) || (hasQty && hasPrice);
        };
        const nodes = Array.from(
          document.querySelectorAll(
            "cart-drawer, #CartDrawer, .cart-drawer, [data-cart-drawer], [id*='cart-drawer' i], [class*='cart-drawer' i], [data-testid='cart-notification'], [class*='bag-drawer' i], [data-testid='bag-drawer'], [role='dialog'], [aria-modal='true'], aside, [class*='drawer' i], [id*='drawer' i], [class*='mini-cart' i], [class*='cart-panel' i], [class*='CartDrawer' i], [id*='CartDrawer' i]",
          ),
        );
        const extras = Array.from(document.querySelectorAll("body *")).filter((node) => {
          const el = node as HTMLElement;
          const style = getComputedStyle(el);
          if (style.position !== "fixed" && style.position !== "sticky") return false;
          const rect = el.getBoundingClientRect();
          return rect.width >= 160 && rect.height >= 120;
        });
        return [...nodes, ...extras].some((node) => {
          const el = node as HTMLElement;
          if (el.hidden) return false;
          if (!visible(el)) return false;
          const text = el.innerText || "";
          if (!looksReal(text)) return false;
          if (extras.includes(node) && !/qty|quantity|remove|cart|bag|basket/i.test(text)) return false;
          return true;
        });
      },
      { productTitle: title },
    )
    .catch(() => false);
}

export async function cartHasVisibleEvidence(page: Page): Promise<boolean> {
  if (await cartPageLooksEmpty(page)) return false;
  if (await drawerHasLineItem(page)) return true;
  if (/\/cart|\/bag|\/basket/i.test(page.url()) || /openCartDrawer=true/i.test(page.url())) {
    return cartDomHasItems(page);
  }
  return false;
}

export async function closeCartDrawer(page: Page): Promise<void> {
  const drawer = page.locator(DRAWER_SELECTOR).first();
  if (!(await drawer.isVisible().catch(() => false))) return;
  const close = drawer.locator("button[aria-label*='close' i], button[aria-label*='dismiss' i], [data-testid*='close' i], button:has-text('Close'), button:has-text('Continue shopping')").first();
  if (await close.isVisible().catch(() => false)) {
    await close.click({ timeout: 800 }).catch(() => undefined);
  } else {
    await page.keyboard.press("Escape").catch(() => undefined);
  }
}

export async function addLooksLoading(page: Page): Promise<boolean> {
  const buttonText = await page
    .locator("form[data-testid='product-form'] button[type='submit'], form#product-form button[type='submit'], button[name='add'], [data-testid='add-to-cart']")
    .first()
    .innerText({ timeout: 300 })
    .catch(() => "");
  const status = await page.locator("#product-status, [role='status']").first().innerText({ timeout: 200 }).catch(() => "");
  return /adding/i.test(buttonText) || /adding/i.test(status);
}

async function cartHasItems(page: Page, platform: ScanPlatform, beforeCount: number | undefined): Promise<boolean> {
  if (await cartPageLooksEmpty(page)) return false;
  if (cartAddOk.has(page)) return true;
  const afterCount = await cartCount(page);
  if (beforeCount !== undefined && afterCount !== undefined && afterCount > beforeCount) return true;
  if (afterCount !== undefined && afterCount > 0 && (beforeCount === undefined || beforeCount === 0)) return true;
  if (platform === "fixture") {
    const fixtureCount = await fixtureCartCount(page);
    if (fixtureCount !== undefined && fixtureCount > 0) return true;
  }
  if (platform === "shopify" || platform === "fixture") {
    const apiCount = await shopifyCartItemCount(page, new URL(page.url()).origin);
    if (apiCount !== undefined && apiCount > 0) return true;
  }
  if (await drawerHasLineItem(page)) return true;
  if (/\/cart|\/bag|\/basket/i.test(page.url())) {
    return cartDomHasItems(page);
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
  watchCartAddResponses(page);
  await dismissConsent(page);
  await dismissConsent(page);
  const title = await page.locator("h1").first().innerText({ timeout: 400 }).catch(() => "");
  if (title) productTitles.set(page, title);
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
    if (await cartHasItems(page, platform, beforeCount)) {
      rememberCartEvidence(page, (await cartCount(page)) ?? 1);
      return;
    }
    const detail = plainStepError(lastError instanceof Error ? lastError.message : "No add-to-cart candidate was clickable.");
    throw new Error(detail.startsWith("CheckoutPulse") ? detail : inconclusiveMessage(detail));
  }
  if (await cartHasItems(page, platform, beforeCount)) {
    rememberCartEvidence(page, (await cartCount(page)) ?? 1);
    return;
  }
  const bannerAfterClick = await consentBannerVisible(page);
  if (bannerAfterClick) await dismissConsent(page);
  if (await cartHasItems(page, platform, beforeCount)) {
    rememberCartEvidence(page, (await cartCount(page)) ?? 1);
    return;
  }
  if (bannerAfterClick || !(await cartHasItems(page, platform, beforeCount))) {
    await dismissConsent(page);
    const evidenceDeadline = Date.now() + 800;
    while (Date.now() < evidenceDeadline && !(await cartHasItems(page, platform, beforeCount))) {
      if (await consentBannerVisible(page)) await dismissConsent(page);
      await sleep(100);
    }
    if (await cartHasItems(page, platform, beforeCount)) {
      rememberCartEvidence(page, (await cartCount(page)) ?? 1);
      return;
    }
    await dismissConsent(page);
    const retry = candidates[0];
    if (retry) {
      try {
        await clickControl(page, retry);
      } catch (err) {
        if (await cartHasItems(page, platform, beforeCount)) {
          rememberCartEvidence(page, (await cartCount(page)) ?? 1);
          return;
        }
        throw new Error(plainStepError(err instanceof Error ? err.message : String(err)));
      }
    }
  }
  if (await cartHasItems(page, platform, beforeCount)) {
    rememberCartEvidence(page, (await cartCount(page)) ?? 1);
    return;
  }
  const evidence = await waitForAddEvidence(page, platform, beforeCount);
  if (evidence === "added") {
    const afterCount = (await cartCount(page)) ?? 1;
    rememberCartEvidence(page, afterCount > 0 ? afterCount : 1);
    const pageError = await page.locator("[role='alert'], .errors, .product-form__error-message, .woocommerce-error").first().innerText({ timeout: 300 }).catch(() => "");
    if (pageError && /error|unavailable|sold out|could not/i.test(pageError)) {
      throw new Error(`Add to cart showed an error: ${pageError}`);
    }
    return;
  }
  if (evidence === "loading") {
    throw new Error("Add to cart stayed in a loading state and the cart stayed empty.");
  }
  const status = platform === "fixture" ? await page.locator("#product-status").innerText({ timeout: 400 }).catch(() => "") : "";
  throw new Error(status ? `Add to cart failed: ${status}` : "Add to cart failed: the cart stayed empty.");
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
  const result = await readShopifyCartItemCount(page, origin);
  return result.count;
}

export async function readShopifyCartItemCount(
  page: Page,
  origin: string,
): Promise<{ count?: number; reason?: string }> {
  const origins = Array.from(
    new Set(
      [origin, (() => {
        try {
          return new URL(page.url()).origin;
        } catch {
          return origin;
        }
      })()].filter(Boolean),
    ),
  );
  const reasons: string[] = [];
  for (const candidate of origins) {
    try {
      const cartJs = new URL("/cart.js", candidate);
      if (/^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(candidate).hostname)) {
        cartJs.search = new URL(page.url()).search;
      }
      const res = await page.request.get(cartJs.toString(), { timeout: 4000 });
      if (!res.ok()) {
        reasons.push(`${cartJs.origin} /cart.js returned ${res.status()}`);
        continue;
      }
      const data = (await res.json()) as { item_count?: number };
      if (typeof data.item_count === "number") return { count: data.item_count };
      reasons.push(`${cartJs.origin} /cart.js had no item_count`);
    } catch (err) {
      reasons.push(`${candidate} /cart.js failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  try {
    const fromPage = await page.evaluate(async () => {
      const res = await fetch("/cart.js", { credentials: "include" });
      if (!res.ok) return { reason: `page fetch /cart.js returned ${res.status}` };
      const data = (await res.json()) as { item_count?: number };
      return typeof data.item_count === "number" ? { count: data.item_count } : { reason: "page fetch /cart.js had no item_count" };
    });
    if (typeof fromPage.count === "number") return { count: fromPage.count };
    if (fromPage.reason) reasons.push(fromPage.reason);
  } catch (err) {
    reasons.push(`page fetch /cart.js failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { reason: reasons.join("; ") || "/cart.js evidence was unavailable" };
}

export async function cartDrawerVisible(page: Page): Promise<boolean> {
  return drawerHasLineItem(page);
}

const CART_LINE_SELECTOR =
  "[data-testid='cart-line'], .cart-item, .cart__item, tr.cart-item, [data-cart-item], cart-items .cart-item, .cart__items .cart-item, .line-item, [class*='line-item'], [class*='cart-item'], [class*='CartItem'], form[action*='/cart'] tr, form[action*='/cart'] .cart-item, #cart .cart-item, cart-items [id^='CartItem']";

export async function cartDomHasItems(page: Page): Promise<boolean> {
  const frames = page.frames();
  for (const frame of frames) {
    const found = await frame
      .evaluate((selector) => {
        const visible = (el: Element) => {
          const node = el as HTMLElement;
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return rect.width >= 8 && rect.height >= 8 && style.visibility !== "hidden" && style.display !== "none";
        };
        const looksReal = (text: string) => {
          const cleaned = text.replace(/\s+/g, " ").trim();
          if (cleaned.length < 4) return false;
          if (/there are currently no items|no items in (?:the|your) (?:cart|bag)|your cart is empty|cart is empty|cart is currently empty|your bag is empty|bag is empty|\b0 items\b/i.test(cleaned)) return false;
          const hasQty = /qty|quantity|remove|×|x\s*\d/i.test(cleaned);
          const hasPrice = /\$\s*\d|\d+\.\d{2}/.test(cleaned);
          const leftover = cleaned.replace(/qty|quantity|remove|\$|\d|[.,]/gi, "").trim();
          return (leftover.length >= 3 && (hasQty || hasPrice)) || (hasQty && hasPrice);
        };
        const text = document.body?.innerText ?? "";
        const lines = Array.from(document.querySelectorAll(selector)).filter((node) => visible(node) && looksReal((node as HTMLElement).innerText || node.textContent || ""));
        const onCart = /\/cart|\/bag|\/basket/i.test(location.pathname) || /openCartDrawer=true/i.test(location.search);
        if (onCart && lines.length > 0) return true;
        const cartForm = document.querySelector("form[action*='/cart'], cart-items, .cart__items, #cart");
        if (onCart && cartForm && looksReal(cartForm.textContent ?? "") && !/cart is empty|no items/i.test(cartForm.textContent ?? "")) return true;
        const qtyRemove = /qty\s*:|quantity|remove/i.test(text);
        const empty = /there are currently no items|no items in (?:the|your) (?:cart|bag)|your cart is empty|cart is empty|cart is currently empty|your bag is empty|bag is empty|\b0 items\b/i.test(text);
        const hasPrice = /\$\s*\d|\d+\.\d{2}/.test(text);
        if (onCart && qtyRemove && hasPrice && !empty) return true;
        if (onCart && qtyRemove && /your cart|shopping cart|your bag/i.test(text) && /[a-z]{3,}/i.test(text) && !empty) return true;
        return false;
      }, CART_LINE_SELECTOR)
      .catch(() => false);
    if (found) return true;
  }
  return false;
}

export async function waitForCartEvidence(page: Page, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cartDomHasItems(page)) return true;
    await sleep(200);
  }
  return cartDomHasItems(page);
}

export async function cartPageLooksRendered(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const text = document.body?.innerText ?? "";
      if (/verifying your connection|your connection needs to be verified/i.test(text)) return false;
      return /\/cart|\/bag|\/basket/i.test(location.pathname) || /openCartDrawer=true/i.test(location.search) || /your cart|shopping cart|your bag/i.test(text);
    })
    .catch(() => false);
}

export async function cartPageLooksEmpty(page: Page): Promise<boolean> {
  return page
    .evaluate(() =>
      /there are currently no items|no items in (?:the|your) (?:cart|bag)|your cart is empty|cart is empty|cart is currently empty|your bag is empty|bag is empty|\b0 items\b/i.test(
        document.body?.innerText ?? "",
      ),
    )
    .catch(() => false);
}

export async function openCart(
  page: Page,
  origin: string,
  platform: ScanPlatform,
  options: { cartJsAllowed?: boolean; cartPageAllowed?: boolean; priorCount?: number } = {},
): Promise<void> {
  const pageOrigin = (() => {
    try {
      return new URL(page.url()).origin;
    } catch {
      return origin;
    }
  })();

  if (platform === "fixture") {
    if (!/\/cart/.test(page.url()) && !/openCartDrawer=true/i.test(page.url())) {
      const navigation = gotoWithAbortRetry(page, withSearch("/cart", page), 8000).catch(() => undefined);
      const visible = page.getByTestId("cart-line").waitFor({ state: "attached", timeout: 8000 }).catch(() => undefined);
      await Promise.race([navigation, visible]);
    }
    const cartJsCount = await shopifyCartItemCount(page, new URL(page.url()).origin);
    if (await cartPageLooksEmpty(page)) throw new Error("The cart page said there are no items in the cart.");
    if (cartJsCount !== undefined && cartJsCount > 0 && (/\/cart|\/bag|\/basket/i.test(page.url()) || /openCartDrawer=true/i.test(page.url()))) return;
    if (await waitForCartEvidence(page, 4000)) return;
    const prior = options.priorCount ?? recalledCartEvidence(page);
    if (prior && prior > 0 && (await cartPageLooksRendered(page)) && !(await cartPageLooksEmpty(page))) return;
    throw new Error(inconclusiveMessage("The cart page did not show line items."));
  }

  let confirmedCount: number | undefined;
  let cartJsReason: string | undefined;
  if (platform === "shopify" && options.cartJsAllowed !== false) {
    const cartJs = await readShopifyCartItemCount(page, pageOrigin || origin);
    confirmedCount = cartJs.count;
    cartJsReason = cartJs.count === undefined ? cartJs.reason : undefined;
    if (confirmedCount !== undefined && confirmedCount > 0) rememberCartEvidence(page, confirmedCount);
  }
  if (options.cartPageAllowed === false) {
    if (await cartHasVisibleEvidence(page)) return;
    const count = await cartCount(page);
    if (count && count > 0) return;
    throw new Error(inconclusiveMessage("Cart page is disallowed by robots.txt and no cart line item or drawer was visible."));
  }

  if (!/\/cart|\/bag|\/basket/i.test(page.url()) && !/openCartDrawer=true/i.test(page.url())) {
    const cartUrl = new URL("/cart", pageOrigin || origin).toString();
    await gotoWithAbortRetry(page, cartUrl, 8000).catch(() => undefined);
  }
  await page.waitForLoadState("domcontentloaded", { timeout: 2000 }).catch(() => undefined);
  if (await waitForCartEvidence(page, 4000)) return;
  if (await cartPageLooksEmpty(page)) throw new Error("The cart page said there are no items in the cart.");
  if (confirmedCount !== undefined && confirmedCount > 0 && (/\/cart|\/bag|\/basket/i.test(page.url()) || (await cartHasVisibleEvidence(page)))) return;
  const prior = options.priorCount ?? recalledCartEvidence(page) ?? (await cartCount(page));
  if (prior && prior > 0 && (await cartPageLooksRendered(page)) && !(await cartPageLooksEmpty(page))) return;
  const detail = cartJsReason ? `The cart page did not show line items. /cart.js: ${cartJsReason}.` : "The cart page did not show line items.";
  throw new Error(inconclusiveMessage(detail));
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
