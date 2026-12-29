import type { BrowserContext, Page } from "playwright-core";
import { hostIsSafeForScan } from "../safety/ssrf.js";
import type { AbortLog } from "./abort-log.js";

const ALLOWED_IMAGE_HOST = /(^|\.)shopify\.com$|(^|\.)shopifycdn\.com$|(^|\.)myshopify\.com$/i;

export async function attachSsrfGuard(
  context: BrowserContext,
  allowLoopback: boolean,
  storeHost?: string,
  abortLog?: AbortLog,
  options: { blockImages?: boolean } = {},
): Promise<void> {
  await context.route("**/*", async (route) => {
    const request = route.request();
    const abort = async () => {
      abortLog?.record(request.url());
      await route.abort();
    };
    try {
      const url = new URL(request.url());
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        await abort();
        return;
      }
      const safe = await hostIsSafeForScan(url.hostname, allowLoopback);
      if (!safe) {
        await abort();
        return;
      }
      const type = request.resourceType();
      if (type === "media" || type === "font") {
        await abort();
        return;
      }
      if (type === "image" && options.blockImages) {
        await abort();
        return;
      }
      if (type === "image" && storeHost) {
        const host = url.hostname.toLowerCase();
        const firstParty = host === storeHost || host.endsWith(`.${storeHost}`) || storeHost.endsWith(`.${host}`);
        if (!firstParty && !ALLOWED_IMAGE_HOST.test(host)) {
          await abort();
          return;
        }
      }
      await route.continue();
    } catch {
      await abort();
    }
  });
}

export async function assertPageUrlSafe(page: Page, allowLoopback: boolean): Promise<void> {
  const current = page.url();
  if (!current || current === "about:blank") return;
  const url = new URL(current);
  const safe = await hostIsSafeForScan(url.hostname, allowLoopback);
  if (!safe) {
    throw new Error("Navigation reached a blocked private or reserved address.");
  }
}
