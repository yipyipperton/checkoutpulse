import type { Page } from "playwright-core";
import { fetchPublic } from "../safety/ssrf.js";
import { pickGenericProductUrl, pickShopifyProduct, pickWooProduct, type ShopifyProduct, type WooProduct } from "./products.js";
import type { ScanPlatform } from "./types.js";
import { SCAN_USER_AGENT } from "./ua.js";

export interface PlatformSignals {
  hostname: string;
  fixtureMeta: boolean;
  shopify: boolean;
  woocommerce: boolean;
}

export function platformFromSignals(signals: PlatformSignals): ScanPlatform {
  const host = signals.hostname.toLowerCase();
  if (signals.fixtureMeta && (host === "127.0.0.1" || host === "localhost" || host === "::1")) {
    return "fixture";
  }
  if (host.endsWith("myshopify.com") || signals.shopify) return "shopify";
  if (signals.woocommerce) return "woocommerce";
  return "generic";
}

export async function detectPlatform(page: Page, url: URL): Promise<ScanPlatform> {
  const fixtureMeta = (await page.locator('meta[name="checkoutpulse-fixture"]').count().catch(() => 0)) > 0;
  const shopify = await page
    .evaluate(() => {
      const w = window as unknown as { Shopify?: unknown };
      return Boolean(w.Shopify) || Boolean(document.querySelector('link[href*="cdn.shopify.com"], script[src*="cdn.shopify.com"]'));
    })
    .catch(() => false);
  const woocommerce = await page
    .evaluate(() =>
      Boolean(
        document.querySelector(
          "body.woocommerce, body.woocommerce-page, link[href*='woocommerce'], script[src*='woocommerce']",
        ),
      ),
    )
    .catch(() => false);
  return platformFromSignals({
    hostname: url.hostname,
    fixtureMeta,
    shopify,
    woocommerce,
  });
}

export async function confirmShopifyCartJs(page: Page, platform: ScanPlatform): Promise<ScanPlatform> {
  if (platform !== "shopify") return platform;
  try {
    const cartJs = await page.request.get(new URL("/cart.js", page.url()).toString(), { timeout: 2500 });
    if (cartJs.status() === 404) return "generic";
  } catch {
    // Keep the Shopify guess if the probe itself failed.
  }
  return platform;
}

async function readJson(url: string, allowLoopback: boolean): Promise<unknown | undefined> {
  try {
    const res = await fetchPublic(url, { headers: { "user-agent": SCAN_USER_AGENT, accept: "application/json" } }, { allowLoopback });
    if (!res.ok) return undefined;
    return await res.json();
  } catch {
    return undefined;
  }
}

export async function findAlternativeProductUrl(
  current: URL,
  currentUrl: string,
  allowLoopback = false,
): Promise<string | undefined> {
  const catalog = (await readJson(new URL("/products.json?limit=50", current.origin).toString(), allowLoopback)) as
    | { products?: ShopifyProduct[] }
    | undefined;
  const currentHandle = new URL(currentUrl).pathname.split("/").filter(Boolean).pop();
  const products = (catalog?.products ?? []).filter((product) => product.handle && product.handle !== currentHandle);
  const picked = pickShopifyProduct(products);
  if (!picked) return undefined;
  return new URL(`/products/${picked.handle}?variant=${picked.variantId}`, current.origin).toString();
}

export async function findProductUrl(
  page: Page,
  current: URL,
  platform: ScanPlatform,
  allowLoopback = false,
): Promise<string | undefined> {
  const onProduct = /\/products\/|\/product\//i.test(page.url()) || /\/products\/|\/product\//i.test(current.pathname);
  if (platform === "fixture" && onProduct) return page.url();

  if (platform === "shopify") {
    if (onProduct && /\/products\//i.test(page.url())) return page.url();
    const catalog = (await readJson(new URL("/products.json?limit=50", current.origin).toString(), allowLoopback)) as
      | { products?: ShopifyProduct[] }
      | undefined;
    const picked = catalog?.products ? pickShopifyProduct(catalog.products) : undefined;
    if (picked) {
      return new URL(`/products/${picked.handle}?variant=${picked.variantId}`, current.origin).toString();
    }
  }

  if (platform === "woocommerce") {
    const catalog = (await readJson(
      new URL("/wp-json/wc/store/v1/products?per_page=20", current.origin).toString(),
      allowLoopback,
    )) as WooProduct[] | undefined;
    const picked = Array.isArray(catalog) ? pickWooProduct(catalog) : undefined;
    if (picked) return picked.url;
  }

  if (onProduct && platform !== "shopify") return page.url();

  const addToCart = page.locator(
    "button[name='add'], button.single_add_to_cart_button, [data-testid='add-to-cart'], button:has-text('Add to cart')",
  );
  if (await addToCart.first().isVisible().catch(() => false)) {
    return page.url();
  }

  const candidates = await page.evaluate(() =>
    Array.from(document.querySelectorAll("a[href]")).map((anchor) => ({
      href: (anchor as HTMLAnchorElement).href,
      text: (anchor.textContent ?? "").trim(),
    })),
  );
  return pickGenericProductUrl(candidates);
}
