export interface ShopifyVariant {
  id?: number;
  available?: boolean;
  price?: string | number;
  compare_at_price?: string | number | null;
  requires_shipping?: boolean;
  title?: string;
  option1?: string;
  option2?: string;
  option3?: string;
}

export interface ShopifyProduct {
  title?: string;
  handle?: string;
  product_type?: string;
  tags?: string[] | string;
  options?: Array<{ name?: string; values?: string[] } | string>;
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

export interface RankedShopifyProduct {
  handle: string;
  variantId: number;
  title: string;
  price: number;
}

const GIFT_CARD = /gift[\s-]?card|egift|e-gift/i;
const SUBSCRIPTION = /subscription|subscribe|selling[\s-]?plan|recurring/i;
const ACCESSORY = /accessor|sample|swatch|add-?on|sticker|care kit|gift wrap|shipping protection/i;
const BUNDLE = /\bbundle\b|\bkit\b|\bset\b|gift[\s-]?card|subscription|sample|swatch/i;
const FEATURED = /best[\s-]?seller|featured|popular/i;
const FINAL_SALE = /final[\s-]?sale|last[\s-]?call/i;
const MIN_CHECKOUT_PRICE = 20;
const MAX_CHECKOUT_PRICE = 150;

export function parseShopifyPrice(value: string | number | undefined): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value >= 1000 ? value / 100 : value;
  }
  const raw = String(value ?? "").trim();
  if (!raw) return 0;
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const amount = Number(cleaned);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (!cleaned.includes(".") && amount >= 1000) return amount / 100;
  return amount;
}

function tagsOf(product: ShopifyProduct): string {
  if (Array.isArray(product.tags)) return product.tags.join(" ");
  return product.tags ?? "";
}

export function isUnsuitableProductText(text: string): boolean {
  return GIFT_CARD.test(text) || SUBSCRIPTION.test(text) || BUNDLE.test(text);
}

function optionGroupCount(product: ShopifyProduct): number {
  if (Array.isArray(product.options) && product.options.length > 0) return product.options.length;
  const variant = product.variants?.[0];
  return [variant?.option1, variant?.option2, variant?.option3].filter(Boolean).length || 1;
}

function shopifyCandidate(product: ShopifyProduct): RankedShopifyProduct | undefined {
  const haystack = `${product.title ?? ""} ${product.handle ?? ""} ${product.product_type ?? ""} ${tagsOf(product)}`;
  if (!product.handle || isUnsuitableProductText(haystack) || ACCESSORY.test(haystack)) return undefined;
  if (optionGroupCount(product) > 2) return undefined;
  const variant = (product.variants ?? []).find((item) => {
    if (!item.id || item.available !== true) return false;
    if (item.requires_shipping === false) return false;
    const price = parseShopifyPrice(item.price);
    return price > 0;
  });
  if (!variant?.id) return undefined;
  return {
    handle: product.handle,
    variantId: variant.id,
    title: product.title ?? product.handle,
    price: parseShopifyPrice(variant.price),
  };
}

function isFinalSale(product: ShopifyProduct): boolean {
  return FINAL_SALE.test(`${product.title ?? ""} ${product.handle ?? ""} ${product.product_type ?? ""} ${tagsOf(product)}`);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
}

export function rankShopifyProducts(products: ShopifyProduct[]): RankedShopifyProduct[] {
  const candidates = products
    .map((product) => {
      const ranked = shopifyCandidate(product);
      return ranked ? { ...ranked, finalSale: isFinalSale(product) } : undefined;
    })
    .filter((item): item is RankedShopifyProduct & { finalSale: boolean } => Boolean(item));
  const ordinary = candidates.filter((item) => !item.finalSale);
  const preferred = ordinary.length > 0 ? ordinary : candidates;
  const inRange = preferred.filter((item) => item.price >= MIN_CHECKOUT_PRICE && item.price <= MAX_CHECKOUT_PRICE);
  const cheaper = preferred.filter((item) => item.price > 0 && item.price <= MAX_CHECKOUT_PRICE);
  const pool = inRange.length > 0 ? inRange : cheaper.length > 0 ? cheaper : preferred;
  const mid = median(pool.map((item) => item.price));
  return [...pool]
    .sort((a, b) => Math.abs(a.price - mid) - Math.abs(b.price - mid) || a.price - b.price)
    .map(({ finalSale: _finalSale, ...item }) => item);
}

export function pickShopifyProduct(products: ShopifyProduct[]): { handle: string; variantId: number; title: string } | undefined {
  const picked = rankShopifyProducts(products)[0];
  return picked ? { handle: picked.handle, variantId: picked.variantId, title: picked.title } : undefined;
}

export function pickWooProduct(products: WooProduct[]): { url: string; title: string } | undefined {
  const ranked = products
    .map((product) => {
      const haystack = `${product.name ?? ""} ${product.permalink ?? ""}`;
      const raw = Number(product.prices?.price ?? "0");
      const price = raw >= 200 ? raw / 100 : raw;
      return { product, haystack, price, raw };
    })
    .filter(({ product, haystack, price }) => {
      if (!product.permalink || isUnsuitableProductText(haystack) || ACCESSORY.test(haystack)) return false;
      if (product.is_purchasable === false || product.is_in_stock === false) return false;
      if (product.prices?.price && (!Number.isFinite(price) || price <= 0)) return false;
      return true;
    });
  const inRange = ranked.filter((item) => item.price === 0 || (item.price >= MIN_CHECKOUT_PRICE && item.price <= MAX_CHECKOUT_PRICE));
  const pool = inRange.length > 0 ? inRange : ranked;
  const mid = median(pool.map((item) => item.price).filter((price) => price > 0));
  pool.sort((a, b) => {
    const aSimple = Number(a.product.type === "simple");
    const bSimple = Number(b.product.type === "simple");
    return bSimple - aSimple || Math.abs(a.price - mid) - Math.abs(b.price - mid);
  });
  const picked = pool[0]?.product;
  return picked?.permalink ? { url: picked.permalink, title: picked.name ?? picked.permalink } : undefined;
}

export function scoreProductCandidate(href: string, text: string): number {
  const haystack = `${href} ${text}`;
  if (/cart|checkout|account|login|gift/i.test(haystack) || isUnsuitableProductText(haystack)) return -1;
  let score = 0;
  if (/\/products\/|\/product\//i.test(href)) score += 5;
  if (/shop|buy|add/i.test(text)) score += 1;
  if (/sold[\s-]?out|unavailable|no longer available/i.test(text)) score -= 8;
  if (ACCESSORY.test(haystack) || BUNDLE.test(haystack)) score -= 6;
  if (FEATURED.test(haystack)) score += 3;
  const price = Number((text.match(/\$?\s*(\d+(?:\.\d{2})?)/) ?? [])[1] ?? "");
  if (Number.isFinite(price) && price > 0 && price < MIN_CHECKOUT_PRICE) score -= 4;
  if (Number.isFinite(price) && price > MAX_CHECKOUT_PRICE) score -= 3;
  if (Number.isFinite(price) && price >= MIN_CHECKOUT_PRICE && price <= MAX_CHECKOUT_PRICE) score += 3;
  return score;
}

export function pickGenericProductUrl(candidates: { href: string; text: string }[]): string | undefined {
  const ranked = candidates
    .map((candidate) => ({ ...candidate, score: scoreProductCandidate(candidate.href, candidate.text) }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.href;
}

export function rankGenericProductUrls(candidates: { href: string; text: string }[]): string[] {
  return candidates
    .map((candidate) => ({ ...candidate, score: scoreProductCandidate(candidate.href, candidate.text) }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((candidate) => candidate.href);
}
