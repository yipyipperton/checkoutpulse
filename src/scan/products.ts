export interface ShopifyVariant {
  id?: number;
  available?: boolean;
  price?: string;
  requires_shipping?: boolean;
  title?: string;
}

export interface ShopifyProduct {
  title?: string;
  handle?: string;
  product_type?: string;
  tags?: string[] | string;
  variants?: ShopifyVariant[];
}

export interface WooProduct {
  name?: string;
  permalink?: string;
  type?: string;
  is_purchasable?: boolean;
  is_in_stock?: boolean;
  prices?: { price?: string };
}

const GIFT_CARD = /gift[\s-]?card|egift|e-gift/i;
const SUBSCRIPTION = /subscription|subscribe|selling[\s-]?plan|recurring/i;

function tagsOf(product: ShopifyProduct): string {
  if (Array.isArray(product.tags)) return product.tags.join(" ");
  return product.tags ?? "";
}

export function isUnsuitableProductText(text: string): boolean {
  return GIFT_CARD.test(text) || SUBSCRIPTION.test(text);
}

export function pickShopifyProduct(products: ShopifyProduct[]): { handle: string; variantId: number; title: string } | undefined {
  for (const product of products) {
    const haystack = `${product.title ?? ""} ${product.handle ?? ""} ${product.product_type ?? ""} ${tagsOf(product)}`;
    if (!product.handle || isUnsuitableProductText(haystack)) continue;
    const variant = (product.variants ?? []).find((item) => {
      if (!item.id || item.available === false) return false;
      if (item.requires_shipping === false) return false;
      const price = Number(item.price ?? "0");
      return Number.isFinite(price) && price > 0;
    });
    if (variant?.id) {
      return { handle: product.handle, variantId: variant.id, title: product.title ?? product.handle };
    }
  }
  return undefined;
}

export function pickWooProduct(products: WooProduct[]): { url: string; title: string } | undefined {
  const ranked = [...products].sort((a, b) => Number(b.type === "simple") - Number(a.type === "simple"));
  for (const product of ranked) {
    const haystack = `${product.name ?? ""} ${product.permalink ?? ""}`;
    if (!product.permalink || isUnsuitableProductText(haystack)) continue;
    if (product.is_purchasable === false || product.is_in_stock === false) continue;
    const price = Number(product.prices?.price ?? "0");
    if (product.prices?.price && (!Number.isFinite(price) || price <= 0)) continue;
    return { url: product.permalink, title: product.name ?? product.permalink };
  }
  return undefined;
}

export function scoreProductCandidate(href: string, text: string): number {
  const haystack = `${href} ${text}`;
  if (/cart|checkout|account|login|gift/i.test(haystack) || isUnsuitableProductText(haystack)) return -1;
  let score = 0;
  if (/\/products\/|\/product\//i.test(href)) score += 5;
  if (/shop|buy|add/i.test(text)) score += 1;
  if (/sold[\s-]?out|unavailable/i.test(text)) score -= 4;
  return score;
}

export function pickGenericProductUrl(candidates: { href: string; text: string }[]): string | undefined {
  const ranked = candidates
    .map((candidate) => ({ ...candidate, score: scoreProductCandidate(candidate.href, candidate.text) }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.href;
}
