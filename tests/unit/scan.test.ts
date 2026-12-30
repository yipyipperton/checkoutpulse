import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AbortLog, isAccountOrAuthLink, isFailedToLoadResource } from "../../src/scan/abort-log.js";
import { isAbortedNavigation } from "../../src/scan/actions.js";
import { classifyStepError, isBenignThirdPartyNoise, partitionNetworkEvidence, plainStepError } from "../../src/scan/classify.js";
import { platformFromSignals } from "../../src/scan/detect.js";
import { dedupeIssues, networkIssues } from "../../src/scan/inspect.js";
import { acquireScanSlot, createLaunchGate, releaseScanSlot, resetScanSlots, tryAcquireScanSlot } from "../../src/scan/launch.js";
import { collectMixedContent, mixedContentFromConsole } from "../../src/scan/mixed-content.js";
import { pickShopifyProduct, pickWooProduct } from "../../src/scan/products.js";
import { checkRateLimit, resetRateLimits } from "../../src/scan/ratelimit.js";
import { overallScanStatus, scanOutcomeNote, shapeScanReport } from "../../src/scan/runner.js";
import type { QuickScanReport, ScanIssue } from "../../src/scan/types.js";
import { ROBOTS_CART_STOP_MESSAGE, SCAN_PLATFORM_LIMIT_MS, SCAN_SLOT_WAIT_MS, SCAN_TOTAL_BUDGET_MS } from "../../src/scan/ua.js";
import { parseShopifyPrice, rankShopifyProducts } from "../../src/scan/products.js";
import { isScannerInjectedError } from "../../src/scan/consent.js";
import { parseRobots, pathAllowed } from "../../src/safety/robots.js";

describe("platform detection", () => {
  it("detects fixture, Shopify, WooCommerce, and generic stores", () => {
    expect(platformFromSignals({ hostname: "127.0.0.1", fixtureMeta: true, shopify: false, woocommerce: false })).toBe("fixture");
    expect(platformFromSignals({ hostname: "demo.myshopify.com", fixtureMeta: false, shopify: false, woocommerce: false })).toBe("shopify");
    expect(platformFromSignals({ hostname: "shop.example", fixtureMeta: false, shopify: true, woocommerce: false })).toBe("shopify");
    expect(platformFromSignals({ hostname: "woo.example", fixtureMeta: false, shopify: false, woocommerce: true })).toBe("woocommerce");
    expect(platformFromSignals({ hostname: "shop.example", fixtureMeta: false, shopify: false, woocommerce: false })).toBe("generic");
  });
});

describe("product selection", () => {
  it("skips Shopify gift cards, sold-out, free, and subscription products", () => {
    const catalog = JSON.parse(readFileSync(new URL("../fixtures/shopify-products.json", import.meta.url), "utf8")) as {
      products: Parameters<typeof pickShopifyProduct>[0];
    };
    const picked = pickShopifyProduct(catalog.products);
    expect(picked?.handle).toBe("wool-runner");
    expect(picked?.variantId).toBe(55);
  });

  it("prefers a simple in-stock WooCommerce product", () => {
    const picked = pickWooProduct([
      { name: "Gift Card", permalink: "https://woo.example/product/gift-card", type: "simple", is_in_stock: true, is_purchasable: true, prices: { price: "2500" } },
      { name: "Variable Hoodie", permalink: "https://woo.example/product/hoodie", type: "variable", is_in_stock: true, is_purchasable: true, prices: { price: "4000" } },
      { name: "Ceramic Mug", permalink: "https://woo.example/product/mug", type: "simple", is_in_stock: true, is_purchasable: true, prices: { price: "2800" } },
    ]);
    expect(picked?.url).toContain("/mug");
  });

  it("prefers a featured product above the checkout minimum over a cheap accessory", () => {
    const picked = pickShopifyProduct([
      { title: "Care sample accessory", handle: "care-sample", product_type: "Accessory", tags: ["sample"], variants: [{ id: 1, available: true, price: "8.00", requires_shipping: true }] },
      { title: "Everyday runner", handle: "everyday-runner", product_type: "Shoes", tags: ["bestseller"], variants: [{ id: 2, available: true, price: "28.00", requires_shipping: true }] },
    ]);
    expect(picked?.handle).toBe("everyday-runner");
  });

  it("skips bundles and prefers a median-priced available product", () => {
    const ranked = rankShopifyProducts([
      { title: "Robe Bundle", handle: "robe-bundle", product_type: "Bundle", options: [{ name: "Robe" }, { name: "Slipper" }, { name: "Color" }], variants: [{ id: 1, available: true, price: "200.85", requires_shipping: true }] },
      { title: "Area Rug", handle: "area-rug", product_type: "Rug", options: [{ name: "Size" }], variants: [{ id: 2, available: true, price: "561.00", requires_shipping: true }] },
      { title: "Bath Towel", handle: "bath-towel", product_type: "Towel", options: [{ name: "Color" }], variants: [{ id: 3, available: true, price: "48.00", requires_shipping: true }] },
      { title: "Sheet Set", handle: "sheet-set", product_type: "Set", options: [{ name: "Size" }], variants: [{ id: 4, available: true, price: "120.00", requires_shipping: true }] },
      { title: "Pillowcase", handle: "pillowcase", product_type: "Pillow", options: [{ name: "Color" }], variants: [{ id: 5, available: true, price: "32.00", requires_shipping: true }] },
    ]);
    expect(ranked.map((item) => item.handle).sort()).toEqual(["bath-towel", "pillowcase"]);
    expect(["bath-towel", "pillowcase"]).toContain(ranked[0]?.handle);
  });

  it("parses Shopify variant prices in dollars, strings, and cents", () => {
    expect(parseShopifyPrice("48.00")).toBe(48);
    expect(parseShopifyPrice("$48.00")).toBe(48);
    expect(parseShopifyPrice(48)).toBe(48);
    expect(parseShopifyPrice("56175")).toBe(561.75);
    expect(parseShopifyPrice(56175)).toBe(561.75);
  });

  it("caps ranking near $150 and skips final-sale items when alternatives exist", () => {
    const ranked = rankShopifyProducts([
      { title: "Washable Rug", handle: "washable-rug", product_type: "Rug", variants: [{ id: 9, available: true, price: "56175", compare_at_price: "120.00", requires_shipping: true }] },
      { title: "Final Sale Towel", handle: "final-sale-towel", product_type: "Towel", tags: ["final sale"], variants: [{ id: 8, available: true, price: "40.00", requires_shipping: true }] },
      { title: "Bath Towel", handle: "bath-towel", product_type: "Towel", variants: [{ id: 7, available: true, price: "48.00", requires_shipping: true }] },
    ]);
    expect(ranked.map((item) => item.handle)).toEqual(["bath-towel"]);
    expect(ranked[0]?.price).toBe(48);
  });
});

describe("scan robots handling", () => {
  it("blocks checkout when robots.txt disallows it", () => {
    const { rules } = parseRobots("User-agent: *\nDisallow: /checkout\nDisallow: /cart\n");
    expect(pathAllowed("/products/mug", rules)).toBe(true);
    expect(pathAllowed("/cart", rules)).toBe(false);
    expect(pathAllowed("/checkout", rules)).toBe(false);
  });

  it("uses an informational robots stop message", () => {
    expect(ROBOTS_CART_STOP_MESSAGE).toMatch(/Stopped at the cart/);
    expect(ROBOTS_CART_STOP_MESSAGE).toMatch(/CLI/);
  });
});

describe("third-party noise and step outcomes", () => {
  it("downgrades shop.app CSP and 403 noise", () => {
    expect(isBenignThirdPartyNoise("403 https://shop.app/pay/session", "www.allbirds.com")).toBe(true);
    expect(isBenignThirdPartyNoise("Refused to frame https://shop.app because of CSP", "www.allbirds.com")).toBe(true);
    expect(isBenignThirdPartyNoise("GET https://bat.bing.net/action/0 403", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("GET https://www.google-analytics.com/g/collect 204", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("POST https://www.brooklinen.com/g/collect 204", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("POST https://www.brooklinen.com/g/collect 403", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("POST https://www.gymshark.com/metrics/ga/g/c 403", "www.gymshark.com")).toBe(true);
    expect(isBenignThirdPartyNoise("GET https://www.gymshark.com/analytics/collect 403", "www.gymshark.com")).toBe(true);
    expect(isBenignThirdPartyNoise("GET https://cdn.yofi.ai/pixel 403", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("GET https://api.segment.io/v1/t 200", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("404 https://cdn.attn.tv/tag.js", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("404 https://ads.nextdoor.com/pixel", "www.brooklinen.com")).toBe(true);
    expect(isBenignThirdPartyNoise("403 https://www.redditstatic.com/ads/pixel.js", "www.ruggable.com")).toBe(true);
    expect(isBenignThirdPartyNoise("404 https://static.criteo.net/js/ld/ld.js", "www.bombas.com")).toBe(true);
    expect(isBenignThirdPartyNoise("Cloudflare Turnstile widget failed", "www.bombas.com")).toBe(true);
    expect(isBenignThirdPartyNoise("404 https://www.gymshark.com/cart.js", "www.gymshark.com")).toBe(true);
    expect(isBenignThirdPartyNoise("500 https://www.allbirds.com/cart.js", "www.allbirds.com")).toBe(false);
    expect(isBenignThirdPartyNoise("TypeError: consent-tracking-api failed", "www.kotn.com")).toBe(true);
    expect(isBenignThirdPartyNoise("trekkie shop_events error", "www.chubbies.com")).toBe(true);
    const foreignCert = networkIssues(
      "open_store",
      "desktop",
      [],
      [],
      ["GET https://my.kotn.com/pixel net::ERR_CERT_COMMON_NAME_INVALID"],
      1000,
      6000,
      "www.kotn.com",
    );
    expect(foreignCert.some((issue) => issue.check === "failed_request" && issue.severity === "info")).toBe(true);
    expect(foreignCert.some((issue) => issue.severity === "error")).toBe(false);
    const pixel = networkIssues(
      "open_store",
      "desktop",
      ["TypeError: pixel (https://www.gymshark.com/web-pixels/sandbox/wpm.js)"],
      [],
      [],
      1000,
      6000,
      "www.gymshark.com",
    );
    expect(pixel.some((issue) => issue.severity === "error")).toBe(false);
    expect(pixel.some((issue) => issue.check === "js_error" || issue.check === "third_party_noise")).toBe(true);
    const split = partitionNetworkEvidence(
      ["500 https://www.allbirds.com/cart.js", "403 https://shop.app/checkouts"],
      "www.allbirds.com",
    );
    expect(split.firstParty).toEqual(["500 https://www.allbirds.com/cart.js"]);
    expect(split.thirdPartyNoise).toEqual(["403 https://shop.app/checkouts"]);
  });

  it("treats missing controls and timeouts as inconclusive, and store errors as failures", () => {
    expect(classifyStepError("CheckoutPulse couldn't complete this step. Could not find an add-to-cart control.")).toBe("inconclusive");
    expect(classifyStepError("CheckoutPulse couldn't complete this step. Step timed out after 5000 ms.")).toBe("inconclusive");
    expect(classifyStepError("Add to cart looked like a dead button: no navigation, cart count, or DOM change.")).toBe("failed");
    expect(classifyStepError("Add to cart failed: Could not add to cart.")).toBe("failed");
    expect(plainStepError("locator.click: Timeout 1500ms exceeded.\nCall log:\n  - <div class=\"bag-drawer\"> intercepts pointer events")).toMatch(/covered the control/);
    expect(plainStepError("locator.click: Timeout 1500ms exceeded.\nCall log:\n  - <div class=\"bag-drawer\"> intercepts pointer events")).not.toMatch(/locator\.click|Call log/);
    expect(overallScanStatus({ blocked: false, failed: false, stopped: true, inconclusive: false, timedOut: false })).toBe("stopped");
    expect(overallScanStatus({ blocked: false, failed: false, stopped: false, inconclusive: true, timedOut: false })).toBe("inconclusive");
  });
});

describe("self-inflicted blocking and report cleanup", () => {
  it("ignores aborted resources, Failed to load resource messages, and auth links", () => {
    const abortLog = new AbortLog();
    abortLog.record("https://www.brooklinen.com/fonts/brand.woff2");
    abortLog.record("https://cdn.cookielaw.org/logos/logo.png");
    expect(abortLog.has("https://www.brooklinen.com/fonts/brand.woff2")).toBe(true);
    expect(isFailedToLoadResource("Failed to load resource: net::ERR_FAILED")).toBe(true);
    expect(isAccountOrAuthLink("https://www.allbirds.com/customer_authentication/redirect")).toBe(true);
    expect(isAccountOrAuthLink("https://www.allbirds.com/products/wool-runner")).toBe(false);

    const issues = networkIssues(
      "open_store",
      "desktop",
      ["Uncaught TypeError: boom"],
      [],
      ["GET https://www.brooklinen.com/fonts/brand.woff2 net::ERR_FAILED", "GET https://www.brooklinen.com/cart.js net::ERR_FAILED"],
      1200,
      6000,
      "www.brooklinen.com",
      abortLog,
    );
    expect(issues.some((issue) => issue.check === "js_error" && issue.severity === "warning")).toBe(true);
    const firstParty = networkIssues(
      "open_store",
      "desktop",
      ["Uncaught TypeError: boom (https://www.brooklinen.com/theme.js)"],
      [],
      [],
      1200,
      6000,
      "www.brooklinen.com",
    );
    expect(firstParty.some((issue) => issue.check === "js_error" && issue.severity === "error")).toBe(true);
    const timedOut = networkIssues("add_to_cart", "desktop", [], [], [], 9000, 6000, "www.brooklinen.com", undefined, false);
    expect(timedOut.some((issue) => issue.check === "slow_page")).toBe(false);
    expect(issues.find((issue) => issue.check === "failed_request")?.evidence).toEqual([
      "GET https://www.brooklinen.com/cart.js net::ERR_FAILED",
    ]);
  });

  it("groups repeated issues and keeps the top sample evidence", () => {
    const issues: ScanIssue[] = [
      {
        id: "s1",
        check: "js_error",
        severity: "error",
        stepId: "open_store",
        viewport: "desktop",
        message: "one",
        probableCause: "cause",
        suggestedFix: ["fix"],
        evidence: ["boom-a"],
      },
      {
        id: "s2",
        check: "js_error",
        severity: "error",
        stepId: "find_product",
        viewport: "desktop",
        message: "two",
        probableCause: "cause",
        suggestedFix: ["fix"],
        evidence: ["boom-b", "boom-c", "boom-d"],
      },
    ];
    const grouped = dedupeIssues(issues);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.message).toMatch(/2 time/);
    expect(grouped[0]?.message).toMatch(/open_store:1/);
    expect(grouped[0]?.evidence).toEqual(["boom-a", "boom-b", "boom-c"]);
  });
});

describe("concurrent browser launch", () => {
  it("shares one in-flight launch and retries ETXTBSY once", async () => {
    let launches = 0;
    const fakeBrowser = { isConnected: () => true } as never;
    const gate = createLaunchGate(async () => {
      launches += 1;
      if (launches === 1) throw new Error("browserType.launch: spawn ETXTBSY");
      await new Promise((resolve) => setTimeout(resolve, 30));
      return fakeBrowser;
    });
    const [first, second] = await Promise.all([gate.getBrowser(), gate.getBrowser()]);
    expect(first).toBe(fakeBrowser);
    expect(second).toBe(fakeBrowser);
    expect(launches).toBe(2);
  });
});

describe("report shaping", () => {
  it("always records that the scan stopped before checkout submit", () => {
    const report = shapeScanReport({
      tool: "CheckoutPulse",
      mode: "quick_scan",
      version: "0.2.0",
      generatedAt: "2026-12-29T00:00:00.000Z",
      targetUrl: "https://shop.example/",
      platform: "generic",
      status: "passed",
      checkoutReached: true,
      stoppedBeforeCheckoutSubmit: true,
      pagesVisited: 3,
      durationMs: 1200,
      viewports: [],
      issues: [
        {
          id: "s1",
          check: "js_error",
          severity: "error",
          stepId: "open_checkout",
          viewport: "desktop",
          message: "A script error appeared.",
          probableCause: "",
          suggestedFix: [],
          evidence: ["boom"],
        },
      ],
      notes: [],
      limitations: [],
    } satisfies QuickScanReport);

    expect(report.stoppedBeforeCheckoutSubmit).toBe(true);
    expect(report.issues[0]?.probableCause).toMatch(/uncertain/i);
    expect(report.issues[0]?.suggestedFix.length).toBeGreaterThan(0);
  });
});

describe("mixed content classification", () => {
  it("flags insecure subresources and ignores plain http links", () => {
    const page = "https://www.allbirds.com/";
    expect(
      collectMixedContent(page, [
        { tagName: "A", href: "http://pinterest.com/weareallbirds" },
        { tagName: "IMG", src: "http://cdn.example/pixel.gif" },
        { tagName: "SCRIPT", src: "https://www.allbirds.com/app.js" },
      ]),
    ).toEqual(["http://cdn.example/pixel.gif"]);
    expect(mixedContentFromConsole("Mixed Content: The page requested an insecure image http://cdn.example/pixel.gif")).toBe(
      "http://cdn.example/pixel.gif",
    );
  });
});

describe("scan outcome notes and navigation retry", () => {
  it("names the worst real outcome and retries an aborted navigation", () => {
    expect(
      scanOutcomeNote({
        steps: [{ id: "add_to_cart", name: "Add to cart", status: "failed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] }],
        checkoutReached: false,
      }),
    ).toBe("Problem found at add-to-cart.");
    expect(
      scanOutcomeNote({
        steps: [
          { id: "add_to_cart", name: "Add to cart", status: "passed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
          { id: "open_cart", name: "Open cart", status: "stopped", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
        ],
        checkoutReached: false,
      }),
    ).toBe(ROBOTS_CART_STOP_MESSAGE);
    expect(
      scanOutcomeNote({
        steps: [
          { id: "add_to_cart", name: "Add to cart", status: "passed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
          { id: "open_cart", name: "Open cart", status: "passed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
          { id: "open_checkout", name: "Opening checkout", status: "stopped", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
        ],
        checkoutReached: false,
      }),
    ).toMatch(/Stopped at checkout/);
    expect(
      scanOutcomeNote({
        steps: [
          { id: "add_to_cart", name: "Add to cart", status: "passed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
          { id: "open_cart", name: "Open cart", status: "inconclusive", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
        ],
        checkoutReached: false,
      }),
    ).toBe("The cart step did not finish.");
    expect(
      scanOutcomeNote({
        steps: [
          { id: "add_to_cart", name: "Add to cart", status: "passed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
          { id: "open_cart", name: "Open cart", status: "blocked", durationMs: 10, error: "This store blocks automated visitors.", consoleErrors: [], httpErrors: [], failedRequests: [] },
        ],
        checkoutReached: false,
      }),
    ).toBe("This store blocks automated visitors.");
    expect(
      scanOutcomeNote({
        steps: [],
        checkoutReached: false,
        viewports: [
          {
            viewport: "desktop",
            width: 1280,
            height: 800,
            status: "stopped",
            checkoutReached: false,
            issues: [],
            steps: [
              { id: "open_cart", name: "Open cart", status: "stopped", durationMs: 10, error: "Stopped at the cart per robots.txt.", consoleErrors: [], httpErrors: [], failedRequests: [] },
            ],
          },
          {
            viewport: "mobile",
            width: 390,
            height: 844,
            status: "blocked",
            checkoutReached: false,
            issues: [],
            steps: [
              { id: "open_store", name: "Open store", status: "blocked", durationMs: 10, error: "This store blocks automated visitors.", consoleErrors: [], httpErrors: [], failedRequests: [] },
            ],
          },
        ],
      }),
    ).toBe("This store blocks automated visitors.");
    expect(
      scanOutcomeNote({
        steps: [],
        checkoutReached: true,
        viewports: [
          {
            viewport: "desktop",
            width: 1280,
            height: 800,
            status: "passed",
            checkoutReached: true,
            issues: [],
            steps: [
              { id: "open_checkout", name: "Opening checkout", status: "passed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
            ],
          },
          {
            viewport: "mobile",
            width: 390,
            height: 844,
            status: "inconclusive",
            checkoutReached: false,
            issues: [],
            steps: [
              { id: "open_checkout", name: "Opening checkout", status: "inconclusive", durationMs: 0, error: "This step never started because the scan ran out of time.", consoleErrors: [], httpErrors: [], failedRequests: [] },
            ],
          },
        ],
      }),
    ).toBe("The checkout step did not finish.");
    expect(
      scanOutcomeNote({
        steps: [],
        checkoutReached: false,
        viewports: [
          {
            viewport: "desktop",
            width: 1280,
            height: 800,
            status: "stopped",
            checkoutReached: false,
            issues: [],
            steps: [
              { id: "select_variant", name: "Selecting a variant", status: "passed", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
              { id: "open_checkout", name: "Opening checkout", status: "stopped", durationMs: 10, consoleErrors: [], httpErrors: [], failedRequests: [] },
            ],
          },
          {
            viewport: "mobile",
            width: 390,
            height: 844,
            status: "inconclusive",
            checkoutReached: false,
            issues: [],
            steps: [
              { id: "select_variant", name: "Selecting a variant", status: "inconclusive", durationMs: 7000, error: "CheckoutPulse couldn't complete this step. Step timed out after 7000 ms.", consoleErrors: [], httpErrors: [], failedRequests: [] },
            ],
          },
        ],
      }),
    ).toBe("The variant step did not finish.");
    expect(isAbortedNavigation(new Error("page.goto: net::ERR_ABORTED"))).toBe(true);
  });
});

describe("scan budget and injected errors", () => {
  it("keeps queue wait plus scan budget inside the platform limit", () => {
    expect(SCAN_SLOT_WAIT_MS).toBe(70_000);
    expect(SCAN_TOTAL_BUDGET_MS).toBeGreaterThanOrEqual(70_000);
    expect(SCAN_SLOT_WAIT_MS + 70_000).toBeLessThanOrEqual(SCAN_PLATFORM_LIMIT_MS);
  });

  it("does not treat injected about:blank sandbox errors as store failures", () => {
    expect(isScannerInjectedError("Blocked script execution in 'about:blank' because the document's frame is sandboxed")).toBe(true);
    const issues = networkIssues(
      "open_store",
      "desktop",
      ["Blocked script execution in 'about:blank' because the document's frame is sandboxed and 'allow-scripts' is not set."],
      [],
      [],
      1000,
      6000,
      "www.brooklinen.com",
    );
    expect(issues.some((issue) => issue.check === "js_error")).toBe(false);
  });
});

describe("scan slot queue", () => {
  it("allows two scans, waits for a slot, then returns busy", async () => {
    resetScanSlots();
    expect(tryAcquireScanSlot()).toBe(true);
    expect(tryAcquireScanSlot()).toBe(true);
    expect(tryAcquireScanSlot()).toBe(false);

    const waiting = acquireScanSlot(400);
    setTimeout(() => releaseScanSlot(), 120);
    await expect(waiting).resolves.toBe(true);

    const timedOut = acquireScanSlot(250);
    await expect(timedOut).resolves.toBe(false);
    releaseScanSlot();
    resetScanSlots();
  });
});

describe("scan rate limits", () => {
  it("enforces a per-domain cooldown", () => {
    resetRateLimits();
    expect(checkRateLimit("1.1.1.1", "shop.example", 1_000).ok).toBe(true);
    const second = checkRateLimit("8.8.8.8", "shop.example", 2_000);
    expect(second.ok).toBe(false);
    resetRateLimits();
  });
});
