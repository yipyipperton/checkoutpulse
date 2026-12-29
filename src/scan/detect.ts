import type { Page } from "playwright-core";
import type { ScanPlatform } from "./types.js";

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

export async function findProductUrl(page: Page, current: URL): Promise<string | undefined> {
  if (/\/products\/|\/product\//i.test(current.pathname) || /\/products\/|\/product\//i.test(page.url())) {
    return page.url();
  }
  const addToCart = page.locator(
    "button[name='add'], button.single_add_to_cart_button, [data-testid='add-to-cart'], button:has-text('Add to cart')",
  );
  if (await addToCart.first().isVisible().catch(() => false)) {
    return page.url();
  }
  const href = await page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[];
    const product = anchors.find((a) => /\/products\/|\/product\//i.test(a.href) && !/cart|checkout|account/i.test(a.href));
    return product?.href;
  });
  return href;
}
