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
const ACCESSORY = /accessor|sample|swatch|add-?on|sticker|care kit|gift wrap|shipping protection/i;
const FEATURED = /best[\s-]?seller|featured|popular/i;
const MIN_CHECKOUT_PRICE = 25;

function tagsOf(product: ShopifyProduct): string {
  if (Array.isArray(product.tags)) return product.tags.join(" ");
  return product.tags ?? "";
}

export function isUnsuitableProductText(text: string): boolean {
  return GIFT_CARD.test(text) || SUBSCRIPTION.test(text);
}

function shopifyCandidate(product: ShopifyProduct): { handle: string; variantId: number; title: string; price: number; featured: boolean } | undefined {
  const haystack = `${product.title ?? ""} ${product.handle ?? ""} ${product.product_type ?? ""} ${tagsOf(product)}`;
  if (!product.handle || isUnsuitableProductText(haystack) || ACCESSORY.test(haystack)) return undefined;
  const variant = (product.variants ?? []).find((item) => {
    if (!item.id || item.available === false) return false;
    if (item.requires_shipping === false) return false;
    const price = Number(item.price ?? "0");
    return Number.isFinite(price) && price > 0;
  });
  if (!variant?.id) return undefined;
  return {
    handle: product.handle,
    variantId: variant.id,
    title: product.title ?? product.handle,
    price: Number(variant.price ?? "0"),
    featured: FEATURED.test(haystack),
  };
}

export function pickShopifyProduct(products: ShopifyProduct[]): { handle: string; variantId: number; title: string } | undefined {
  const candidates = products.map(shopifyCandidate).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const preferred = candidates.filter((item) => item.price >= MIN_CHECKOUT_PRICE);
  const pool = preferred.length > 0 ? preferred : candidates;
  pool.sort((a, b) => Number(b.featured) - Number(a.featured) || b.price - a.price);
  const picked = pool[0];
  return picked ? { handle: picked.handle, variantId: picked.variantId, title: picked.title } : undefined;
}

export function pickWooProduct(products: WooProduct[]): { url: string; title: string } | undefined {
  const ranked = products
    .map((product) => {
      const haystack = `${product.name ?? ""} ${product.permalink ?? ""}`;
      const price = Number(product.prices?.price ?? "0");
      return { product, haystack, price };
    })
    .filter(({ product, haystack, price }) => {
      if (!product.permalink || isUnsuitableProductText(haystack) || ACCESSORY.test(haystack)) return false;
      if (product.is_purchasable === false || product.is_in_stock === false) return false;
      if (product.prices?.price && (!Number.isFinite(price) || price <= 0)) return false;
      return true;
    })
    .sort((a, b) => {
      const aOk = a.price >= MIN_CHECKOUT_PRICE || a.price === 0 ? 1 : 0;
      const bOk = b.price >= MIN_CHECKOUT_PRICE || b.price === 0 ? 1 : 0;
      return bOk - aOk || Number(b.product.type === "simple") - Number(a.product.type === "simple") || b.price - a.price;
    });
  const picked = ranked[0]?.product;
  return picked?.permalink ? { url: picked.permalink, title: picked.name ?? picked.permalink } : undefined;
}

export function scoreProductCandidate(href: string, text: string): number {
  const haystack = `${href} ${text}`;
  if (/cart|checkout|account|login|gift/i.test(haystack) || isUnsuitableProductText(haystack)) return -1;
  let score = 0;
  if (/\/products\/|\/product\//i.test(href)) score += 5;
  if (/shop|buy|add/i.test(text)) score += 1;
  if (/sold[\s-]?out|unavailable/i.test(text)) score -= 4;
  if (ACCESSORY.test(haystack)) score -= 6;
  if (FEATURED.test(haystack)) score += 3;
  const price = Number((text.match(/\$?\s*(\d+(?:\.\d{2})?)/) ?? [])[1] ?? "");
  if (Number.isFinite(price) && price > 0 && price < MIN_CHECKOUT_PRICE) score -= 4;
  if (Number.isFinite(price) && price >= MIN_CHECKOUT_PRICE) score += 2;
  return score;
}

export function pickGenericProductUrl(candidates: { href: string; text: string }[]): string | undefined {
  const ranked = candidates
    .map((candidate) => ({ ...candidate, score: scoreProductCandidate(candidate.href, candidate.text) }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.href;
}
