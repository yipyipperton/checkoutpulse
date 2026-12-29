import type { Page } from "playwright";
import type { AdapterId } from "../types.js";
import { fixtureAdapter } from "./fixture.js";
import { genericAdapter } from "./generic.js";
import { shopifyAdapter } from "./shopify.js";
import type { StoreAdapter } from "./types.js";
import { woocommerceAdapter } from "./woocommerce.js";

export const ADAPTERS: Record<AdapterId, StoreAdapter> = {
  fixture: fixtureAdapter,
  shopify: shopifyAdapter,
  woocommerce: woocommerceAdapter,
  generic: genericAdapter,
};

export function listAdapters(): StoreAdapter[] {
  return [fixtureAdapter, shopifyAdapter, woocommerceAdapter, genericAdapter];
}

export async function resolveAdapter(
  requested: AdapterId | "auto",
  page: Page,
  url: URL,
): Promise<StoreAdapter> {
  if (requested !== "auto") {
    const adapter = ADAPTERS[requested];
    if (!adapter) throw new Error(`Unknown adapter: ${requested}`);
    return adapter;
  }
  for (const adapter of [fixtureAdapter, shopifyAdapter, woocommerceAdapter]) {
    if (await adapter.detect(page, url)) return adapter;
  }
  return genericAdapter;
}
