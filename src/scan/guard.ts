import type { BrowserContext, Page } from "playwright-core";
import { hostIsSafeForScan } from "../safety/ssrf.js";

export async function attachSsrfGuard(context: BrowserContext, allowLoopback: boolean): Promise<void> {
  await context.route("**/*", async (route) => {
    try {
      const url = new URL(route.request().url());
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        await route.abort();
        return;
      }
      const safe = await hostIsSafeForScan(url.hostname, allowLoopback);
      if (!safe) {
        await route.abort();
        return;
      }
      await route.continue();
    } catch {
      await route.abort();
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
