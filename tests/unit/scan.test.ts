import { describe, expect, it } from "vitest";
import { platformFromSignals } from "../../src/scan/detect.js";
import { checkRateLimit, resetRateLimits } from "../../src/scan/ratelimit.js";
import { shapeScanReport } from "../../src/scan/runner.js";
import type { QuickScanReport } from "../../src/scan/types.js";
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

describe("scan robots handling", () => {
  it("blocks checkout when robots.txt disallows it", () => {
    const { rules } = parseRobots("User-agent: *\nDisallow: /checkout\nDisallow: /cart\n");
    expect(pathAllowed("/products/mug", rules)).toBe(true);
    expect(pathAllowed("/cart", rules)).toBe(false);
    expect(pathAllowed("/checkout", rules)).toBe(false);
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

describe("scan rate limits", () => {
  it("enforces a per-domain cooldown", () => {
    resetRateLimits();
    expect(checkRateLimit("1.1.1.1", "shop.example", 1_000).ok).toBe(true);
    const second = checkRateLimit("8.8.8.8", "shop.example", 2_000);
    expect(second.ok).toBe(false);
    resetRateLimits();
  });
});
