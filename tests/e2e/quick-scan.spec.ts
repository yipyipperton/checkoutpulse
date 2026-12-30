import { expect, test } from "@playwright/test";
import { chromium } from "playwright-core";
import { startFixtureServer } from "../../src/fixture/server.js";
import { cartDomHasItems } from "../../src/scan/actions.js";
import { runQuickScan } from "../../src/scan/runner.js";
import { ROBOTS_CART_STOP_MESSAGE } from "../../src/scan/ua.js";

const BASE = "http://127.0.0.1:4173/products/aurora-mug";

test("healthy fixture quick scan reaches checkout and stops before submit", async () => {
  const report = await runQuickScan({
    url: BASE,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.mode).toBe("quick_scan");
  expect(report.stoppedBeforeCheckoutSubmit).toBe(true);
  expect(report.platform).toBe("fixture");
  expect(report.checkoutReached).toBe(true);
  expect(report.status).toBe("passed");

  const checkout = report.viewports[0]?.steps.find((step) => step.id === "open_checkout");
  expect(checkout?.status).toBe("passed");
  expect(checkout?.url ?? "").toMatch(/\/checkout/);
  expect(checkout?.url ?? "").not.toMatch(/confirmation/);
  expect(report.viewports[0]?.steps.some((step) => /pay|submit|confirmation/i.test(step.id))).toBe(false);
  expect(report.notes[0]).toBe("Reached checkout page, stopped before submit.");
  expect(report.notes.some((note) => /Overhead outside recorded steps/i.test(note))).toBe(true);
  for (const step of report.viewports[0]?.steps.filter((item) => item.status !== "skipped") ?? []) {
    expect(step.screenshotJpeg).toMatch(/^data:image\/jpeg/);
  }
});

test("detects a broken add to cart on the fixture store", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=broken_add_to_cart`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.stoppedBeforeCheckoutSubmit).toBe(true);
  expect(report.checkoutReached).toBe(false);
  const add = report.viewports[0]?.steps.find((step) => step.id === "add_to_cart");
  expect(add?.status).toBe("failed");
  expect(add?.error ?? "").toMatch(/cart|dead button|failed/i);
  expect(report.viewports[0]?.steps.find((step) => step.id === "open_cart")?.status).toBe("skipped");
  expect(report.viewports[0]?.steps.find((step) => step.id === "open_checkout")?.status).toBe("skipped");
  expect(report.notes[0]).toMatch(/Problem found at add-to-cart/);
});

test("does not treat a stuck Adding button as a successful add", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=add_stuck`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.checkoutReached).toBe(false);
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("failed");
  expect(report.viewports[0]?.steps.find((step) => step.id === "open_checkout")?.status).toBe("skipped");
});

test("dismisses a consent overlay before adding to cart", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=consent_overlay`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
  expect(report.issues.some((issue) => issue.check === "consent_dismissed" && issue.severity === "info")).toBe(true);
});

test("does not mark a variant selected while the button still says Select a size", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=broken_size`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "select_variant")?.status).not.toBe("passed");
  expect(report.checkoutReached).toBe(false);
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("skipped");
});

test("adds from the product form on mobile when a carousel button is also present", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=carousel_add`,
    allowLoopback: true,
    viewports: ["mobile"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("records a checkout JavaScript error without submitting the form", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=js_error_checkout`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.stoppedBeforeCheckoutSubmit).toBe(true);
  expect(report.checkoutReached).toBe(true);
  expect(report.issues.some((issue) => issue.check === "js_error")).toBe(true);
  const checkout = report.viewports[0]?.steps.find((step) => step.id === "open_checkout");
  expect(checkout?.url ?? "").not.toMatch(/confirmation/);
});

test("stops on a fixture CAPTCHA page", async () => {
  const report = await runQuickScan({
    url: "http://127.0.0.1:4173/captcha",
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.status).toBe("blocked");
  expect(report.checkoutReached).toBe(false);
  expect(report.issues.some((issue) => /blocks automated visitors|bot protection/i.test(issue.message))).toBe(true);
});

test("runs desktop first, then mobile with the remaining time", async () => {
  const report = await runQuickScan({
    url: BASE,
    allowLoopback: true,
    viewports: ["desktop", "mobile"],
  });

  expect(report.viewports.map((item) => item.viewport)).toEqual(["desktop", "mobile"]);
  const desktop = report.viewports.find((item) => item.viewport === "desktop");
  const mobile = report.viewports.find((item) => item.viewport === "mobile");
  expect(desktop?.steps.find((step) => step.id === "open_store")?.status).toBe("passed");
  expect(mobile?.steps.find((step) => step.id === "open_store")?.status).toBe("passed");
  expect(mobile?.skipped).toBeFalsy();
  expect(report.checkoutReached).toBe(true);
});

test("returns a partial report before a short deadline on a slow fixture", async () => {
  const started = Date.now();
  const report = await runQuickScan({
    url: `${BASE}?delay=7000`,
    allowLoopback: true,
    viewports: ["desktop"],
    totalBudgetMs: 4000,
  });
  const elapsed = Date.now() - started;

  expect(elapsed).toBeLessThan(15_000);
  expect(report.durationMs).toBeLessThan(15_000);
  expect(report.checkoutReached).toBe(false);
  expect(["partial", "inconclusive"]).toContain(report.status);
  expect(report.notes.some((note) => /partial report|time budget|ran out of time|never started/i.test(note))).toBe(true);
  expect(report.viewports[0]?.steps.some((step) => step.status === "inconclusive" || /ran out of time|never started/i.test(step.error ?? ""))).toBe(
    true,
  );
  const neverStarted = report.viewports[0]?.steps.find((step) => /never started/i.test(step.error ?? ""));
  if (neverStarted) expect(neverStarted.durationMs).toBe(0);
});

test("clicks the visible add-to-cart button when a hidden duplicate comes first", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=hidden_add_duplicate`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("selects a size before a disabled add-to-bag button", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=size_required`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "select_variant")?.status).toBe("passed");
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("selects the first in-stock Gymshark-style size label", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=gymshark_sizes`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "select_variant")?.status).toBe("passed");
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("dismisses a late Reject Optional banner", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=consent_late`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.issues.some((issue) => issue.check === "consent_dismissed")).toBe(true);
  expect(report.issues.some((issue) => issue.check === "consent_dismissed" && /Reject Optional|reject optional/i.test(issue.evidence.join(" ") + issue.message))).toBe(true);
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
});

test("dismisses consent inside a shadow root and an iframe", async () => {
  for (const mode of ["consent_shadow", "consent_frame"]) {
    const report = await runQuickScan({
      url: `${BASE}?fail=${mode}`,
      allowLoopback: true,
      viewports: ["desktop"],
    });
    expect(report.issues.some((issue) => issue.check === "consent_dismissed")).toBe(true);
    expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  }
});

test("passes the cart step when line items are visible before the load event", async () => {
  const started = Date.now();
  const report = await runQuickScan({
    url: `${BASE}?fail=cart_hold_load`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(Date.now() - started).toBeLessThan(30_000);
  const cart = report.viewports[0]?.steps.find((step) => step.id === "open_cart");
  expect(cart?.status).toBe("passed");
  expect(cart?.screenshotJpeg).toMatch(/^data:image\/jpeg/);
});

test("does not re-click a consent banner that stays on the page", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const started = Date.now();
  const report = await runQuickScan({
    url: `${BASE}?fail=consent_loop`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(Date.now() - started).toBeLessThan(30_000);
  expect(clicks.clicks.length).toBeLessThanOrEqual(3);
  expect(clicks.clicks.length).toBeGreaterThan(0);
  expect(report.issues.filter((issue) => issue.check === "consent_dismissed").length).toBeLessThanOrEqual(1);
  expect(report.issues.some((issue) => /reject optional\|reject all|accept all\|accept|\^\(close/i.test(issue.evidence.join(" ")))).toBe(false);
});

test("prefers Reject All over Accept All Cookies in the same banner", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const report = await runQuickScan({
    url: `${BASE}?fail=consent_prefer_reject`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(clicks.clicks).toEqual(["Reject All"]);
  expect(report.issues.some((issue) => issue.check === "consent_dismissed" && /Reject All/.test(issue.message + issue.evidence.join(" ")))).toBe(true);
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
});

test("does not click a generic Close control outside a consent container", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const report = await runQuickScan({
    url: `${BASE}?fail=generic_close`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(clicks.clicks).toEqual([]);
  expect(report.checkoutReached).toBe(true);
});

test("ignores sandbox about:blank script errors from injected consent code", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=sandbox_frame`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.checkoutReached).toBe(true);
  expect(report.issues.some((issue) => /Blocked script execution in ['"]about:blank/i.test(issue.evidence.join(" ") + issue.message))).toBe(false);
  expect(report.viewports[0]?.steps.some((step) => step.consoleErrors.some((entry) => /Blocked script execution/i.test(entry)))).toBe(false);
});

test("finishes a slow store with late banners and heavy DOM mutations", async () => {
  const started = Date.now();
  const report = await runQuickScan({
    url: `${BASE}?fail=slow_store`,
    allowLoopback: true,
    viewports: ["desktop", "mobile"],
  });

  expect(Date.now() - started).toBeLessThan(60_000);
  expect(report.viewports.find((item) => item.viewport === "mobile")?.skipped).toBeFalsy();
  expect(report.issues.filter((issue) => issue.check === "consent_dismissed").length).toBeLessThanOrEqual(2);
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  for (const viewport of report.viewports.filter((item) => !item.skipped)) {
    for (const step of viewport.steps.filter((item) => item.status !== "skipped" && item.durationMs > 0)) {
      expect(step.screenshotJpeg).toMatch(/^data:image\/jpeg/);
    }
  }
});

test("detects Shopify Dawn and custom theme cart line items", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const mode of ["cart_dawn", "cart_custom"]) {
      await page.goto(`http://127.0.0.1:4173/cart?fail=${mode}`);
      expect(await cartDomHasItems(page)).toBe(true);
      const report = await runQuickScan({
        url: `${BASE}?fail=${mode}`,
        allowLoopback: true,
        viewports: ["desktop"],
      });
      expect(report.viewports[0]?.steps.find((step) => step.id === "open_cart")?.status).toBe("passed");
      expect(report.checkoutReached).toBe(true);
    }
  } finally {
    await browser.close();
  }
});

test("treats /cart.js item_count as cart evidence when line items are missing from the DOM", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=cart_js_only`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "open_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("waits for late Qty and Remove cart text when line-item selectors are absent", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=cart_qty_late`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "open_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("accepts a cart drawer after /cart redirects away from the cart path", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=cart_drawer`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "open_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("prefers essential-only cookies over accept all", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const report = await runQuickScan({
    url: `${BASE}?fail=consent_essential`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(clicks.clicks).toEqual(["Accept only essential cookies"]);
  expect(report.issues.some((issue) => issue.check === "consent_dismissed" && /essential/i.test(issue.message + issue.evidence.join(" ")))).toBe(true);
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
});

test("labels a marketing Dismiss as a non-consent popup", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const report = await runQuickScan({
    url: `${BASE}?fail=marketing_dismiss`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(clicks.clicks).toEqual(["Dismiss"]);
  expect(report.issues.some((issue) => issue.check === "consent_dismissed" && /non-consent popup/i.test(issue.message + issue.evidence.join(" ")))).toBe(true);
  expect(report.issues.some((issue) => /cookie or consent banner/i.test(issue.message + issue.evidence.join(" ")) && /Dismiss/.test(issue.message + issue.evidence.join(" ")))).toBe(false);
  expect(report.checkoutReached).toBe(true);
});

test("marks a bot-verification cart page as blocked by store protection", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=bot_verify`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  const blocked = report.viewports[0]?.steps.find((step) => step.status === "blocked");
  expect(blocked?.error).toMatch(/This store blocks automated visitors/);
  expect(blocked?.id === "add_to_cart" || blocked?.id === "open_cart").toBe(true);
  expect(report.viewports[0]?.steps.find((step) => step.id === "open_cart")?.status).not.toBe("failed");
  expect(report.viewports[0]?.steps.find((step) => step.id === "open_cart")?.status).not.toBe("inconclusive");
  expect(report.notes[0]).toBe("This store blocks automated visitors.");
  expect(report.status).toBe("blocked");
});

test("blocks a Bombas-style homepage security checkpoint before judging later steps", async () => {
  const report = await runQuickScan({
    url: "http://127.0.0.1:4173/?fail=checkpoint_home",
    allowLoopback: true,
    viewports: ["desktop"],
  });

  const open = report.viewports[0]?.steps.find((step) => step.id === "open_store");
  expect(open?.status).toBe("blocked");
  expect(open?.error).toMatch(/This store blocks automated visitors/);
  expect(report.viewports[0]?.steps.find((step) => step.id === "select_variant")?.status).not.toBe("passed");
  expect(report.viewports[0]?.steps.find((step) => step.id === "find_product")?.status).toBe("skipped");
  expect(report.notes[0]).toBe("This store blocks automated visitors.");
  expect(report.status).toBe("blocked");
});

test("passes add-to-cart when a Ruggable-style drawer shows the line item", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=ruggable_drawer`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  const add = report.viewports[0]?.steps.find((step) => step.id === "add_to_cart");
  expect(add?.status).toBe("passed");
  expect(add?.error ?? "").not.toMatch(/covered the control|cart stayed empty/i);
  expect(report.checkoutReached).toBe(true);
});

test("does not treat an unrelated cart-looking element as cart evidence", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${BASE}?fail=fake_cart_match`);
    expect(await cartDomHasItems(page)).toBe(false);
  } finally {
    await browser.close();
  }

  const report = await runQuickScan({
    url: `${BASE}?fail=fake_cart_match`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const cart = report.viewports[0]?.steps.find((step) => step.id === "open_cart");
  expect(cart?.status).toBe("passed");
  expect(cart?.url ?? "").toMatch(/\/cart/);
  expect(report.checkoutReached).toBe(true);
});

test("clicks the main product add button on mobile instead of a recommendation quick view", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=quick_view_add,explore_popup`,
    allowLoopback: true,
    viewports: ["mobile"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("prefers a checkout-priced product over a cheap accessory", async () => {
  const report = await runQuickScan({
    url: "http://127.0.0.1:4173/?fail=prefer_price",
    allowLoopback: true,
    viewports: ["desktop"],
  });

  const product = report.viewports[0]?.steps.find((step) => step.id === "find_product");
  expect(product?.status).toBe("passed");
  expect(product?.url ?? "").toMatch(/aurora-mug/);
  expect(product?.url ?? "").not.toMatch(/care-sample/);
  expect(report.viewports[0]?.steps.find((step) => step.id === "open_store")?.screenshotJpeg).toMatch(/^data:image\/jpeg/);
  expect(report.checkoutReached).toBe(true);
});

test("does not log a missing /cart.js as a store error", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=fake_shopify,no_cart_js`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  const cartJsErrors = report.viewports[0]?.steps.flatMap((step) => step.httpErrors).filter((entry) => /\/cart\.js/.test(entry) && /404/.test(entry)) ?? [];
  expect(report.issues.some((issue) => issue.check === "http_error" && issue.evidence.some((entry) => /\/cart\.js/.test(entry)))).toBe(false);
  expect(cartJsErrors.length === 0 || report.issues.some((issue) => issue.check === "third_party_noise")).toBe(true);
  expect(report.checkoutReached).toBe(true);
});

test("passes add-to-cart when a bag drawer opens and /cart.js is missing", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=bag_drawer,no_cart_js`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  const add = report.viewports[0]?.steps.find((step) => step.id === "add_to_cart");
  expect(add?.status).toBe("passed");
  expect(add?.error ?? "").not.toMatch(/locator\.|Call log|intercepts pointer events/i);
  expect(report.checkoutReached).toBe(true);
});

test("closes an Explore this product popup and labels Dismiss as non-consent", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const report = await runQuickScan({
    url: `${BASE}?fail=explore_popup`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(clicks.clicks).toContain("Dismiss");
  expect(report.issues.some((issue) => issue.check === "consent_dismissed" && /non-consent popup/i.test(issue.message + issue.evidence.join(" ")))).toBe(true);
  expect(report.checkoutReached).toBe(true);
});

test("still starts mobile when desktop is capped", async () => {
  const report = await runQuickScan({
    url: `${BASE}?delay=8000`,
    allowLoopback: true,
    viewports: ["desktop", "mobile"],
    totalBudgetMs: 12_000,
  });

  expect(report.viewports.find((item) => item.viewport === "mobile")?.skipped).toBeFalsy();
  expect(report.notes.some((note) => /Overhead outside recorded steps/i.test(note))).toBe(true);
});

test("stops at the cart with an informational robots outcome after checking earlier steps", async () => {
  const fixture = await startFixtureServer(4176, "User-agent: *\nDisallow: /cart\nDisallow: /checkout\n");
  try {
    const report = await runQuickScan({
      url: "http://127.0.0.1:4176/products/aurora-mug",
      allowLoopback: true,
      viewports: ["desktop", "mobile"],
    });

    expect(report.status).toBe("stopped");
    expect(report.checkoutReached).toBe(false);
    expect(report.stoppedBeforeCheckoutSubmit).toBe(true);
    expect(report.notes.some((note) => note.includes(ROBOTS_CART_STOP_MESSAGE))).toBe(true);
    expect(report.issues.some((issue) => issue.check === "robots_disallow" && issue.severity === "info")).toBe(true);

    for (const viewport of report.viewports.filter((item) => !item.skipped)) {
      expect(viewport.steps.find((step) => step.id === "open_store")?.status).toBe("passed");
      expect(viewport.steps.find((step) => step.id === "find_product")?.status).toBe("passed");
      expect(viewport.steps.find((step) => step.id === "select_variant")?.status).toBe("passed");
      expect(viewport.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
      expect(viewport.steps.find((step) => step.id === "open_cart")?.status).toBe("stopped");
      expect(viewport.steps.find((step) => step.id === "open_cart")?.error).toBe(ROBOTS_CART_STOP_MESSAGE);
      expect(viewport.steps.find((step) => step.id === "open_checkout")?.status).toBe("skipped");
    }
    expect(report.mobile?.ran).toBe(true);
  } finally {
    await fixture.close();
  }
});

test("two sequential scans in one process do not share cookies", async () => {
  const before = (await (await fetch("http://127.0.0.1:4173/api/sessions")).json()) as { sessions: Array<{ id: string; itemCount: number }> };
  const beforeFilled = before.sessions.filter((item) => item.itemCount > 0).length;
  const first = await runQuickScan({ url: BASE, allowLoopback: true, viewports: ["desktop"] });
  const mid = (await (await fetch("http://127.0.0.1:4173/api/sessions")).json()) as { sessions: Array<{ id: string; itemCount: number }> };
  const second = await runQuickScan({ url: BASE, allowLoopback: true, viewports: ["desktop"] });
  const after = (await (await fetch("http://127.0.0.1:4173/api/sessions")).json()) as { sessions: Array<{ id: string; itemCount: number }> };

  expect(first.checkoutReached).toBe(true);
  expect(second.checkoutReached).toBe(true);
  expect(mid.sessions.filter((item) => item.itemCount > 0).length).toBe(beforeFilled + 1);
  expect(after.sessions.filter((item) => item.itemCount > 0).length).toBe(beforeFilled + 2);
});

test("fails a discontinued product page instead of marking it passed", async () => {
  const report = await runQuickScan({
    url: "http://127.0.0.1:4173/products/gone-robe",
    allowLoopback: true,
    viewports: ["desktop"],
  });

  const product = report.viewports[0]?.steps.find((step) => step.id === "find_product");
  expect(product?.status).not.toBe("passed");
  expect(report.viewports[0]?.steps.find((step) => step.id === "select_variant")?.status).not.toBe("passed");
});

test("selects every required option group on a bundle-style product", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=bundle_options`,
    allowLoopback: true,
    viewports: ["desktop"],
  });

  expect(report.viewports[0]?.steps.find((step) => step.id === "select_variant")?.status).toBe("passed");
  expect(report.viewports[0]?.steps.find((step) => step.id === "add_to_cart")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("closes a marketing email popup with No thanks or Close", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const report = await runQuickScan({
    url: `${BASE}?fail=email_popup`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(clicks.clicks.some((label) => /no thanks|close/i.test(label))).toBe(true);
  expect(report.issues.some((issue) => issue.check === "consent_dismissed" && /non-consent popup/i.test(issue.message + issue.evidence.join(" ")))).toBe(true);
  expect(report.checkoutReached).toBe(true);
});

test("passes find product when the PDP is usable before the load event", async () => {
  const started = Date.now();
  const report = await runQuickScan({
    url: `${BASE}?fail=slow_pdp_load`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const product = report.viewports[0]?.steps.find((step) => step.id === "find_product");
  expect(product?.status).toBe("passed");
  expect(product?.durationMs ?? 99_000).toBeLessThan(8_000);
  expect(Date.now() - started).toBeLessThan(40_000);
  expect(report.debug?.some((entry) => /find_product verify/.test(entry))).toBe(true);
});

test("does not wait out a slow products.json before using the open product page", async () => {
  const report = await runQuickScan({
    url: "http://127.0.0.1:4173/?fail=slow_catalog",
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const product = report.viewports[0]?.steps.find((step) => step.id === "find_product");
  expect(product?.status).toBe("passed");
  expect(product?.url ?? "").toMatch(/aurora-mug/);
  expect(report.debug?.some((entry) => /find_product ranking/.test(entry))).toBe(true);
});

test("ranks a cents-priced catalog and skips the expensive rug", async () => {
  const report = await runQuickScan({
    url: "http://127.0.0.1:4173/?fail=catalog_rank",
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const product = report.viewports[0]?.steps.find((step) => step.id === "find_product");
  expect(product?.status).toBe("passed");
  expect(product?.url ?? "").toMatch(/bath-towel/);
  expect(product?.url ?? "").not.toMatch(/washable-rug|final-sale-towel/);
});

test("retries the next catalog candidate after a discontinued product 404", async () => {
  const report = await runQuickScan({
    url: "http://127.0.0.1:4173/?fail=catalog_retry",
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const product = report.viewports[0]?.steps.find((step) => step.id === "find_product");
  expect(product?.status).toBe("passed");
  expect(product?.url ?? "").not.toMatch(/gone-polo/);
  expect(product?.url ?? "").toMatch(/aurora-mug|bath-towel/);
});

test("fails add to cart when the cart page says there are no items", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=empty_cart_badge`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const add = report.viewports[0]?.steps.find((step) => step.id === "add_to_cart");
  const cart = report.viewports[0]?.steps.find((step) => step.id === "open_cart");
  expect(add?.status).not.toBe("passed");
  expect(cart?.status === undefined || cart.status !== "passed").toBe(true);
  expect(report.checkoutReached).toBe(false);
});

test("closes a storage preferences panel and an Escape-resistant offer", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const prefs = await runQuickScan({
    url: `${BASE}?fail=storage_prefs`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  expect(prefs.issues.some((issue) => issue.check === "consent_dismissed" && /Save preferences|Reject all|Confirm my choices/i.test(issue.message + issue.evidence.join(" ")))).toBe(true);
  expect(prefs.checkoutReached).toBe(true);

  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const offer = await runQuickScan({
    url: `${BASE}?fail=escape_popup`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };
  expect(clicks.clicks.some((label) => /no thanks|backdrop/i.test(label))).toBe(true);
  expect(offer.issues.some((issue) => issue.check === "consent_dismissed" && /non-consent popup/i.test(issue.message + issue.evidence.join(" ")))).toBe(true);
  expect(offer.checkoutReached).toBe(true);
});

test("selects a variant that becomes selected after a short delay", async () => {
  const report = await runQuickScan({
    url: `${BASE}?fail=variant_late`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  expect(report.viewports[0]?.steps.find((step) => step.id === "select_variant")?.status).toBe("passed");
  expect(report.checkoutReached).toBe(true);
});

test("prefers reject after opening a manage-cookies path", async () => {
  await fetch("http://127.0.0.1:4173/api/consent-reset", { method: "POST" });
  const report = await runQuickScan({
    url: `${BASE}?fail=consent_manage`,
    allowLoopback: true,
    viewports: ["desktop"],
  });
  const clicks = (await (await fetch("http://127.0.0.1:4173/api/consent-clicks")).json()) as { clicks: string[] };

  expect(clicks.clicks).toContain("Reject all");
  expect(clicks.clicks).not.toContain("Accept All Cookies");
  expect(report.checkoutReached).toBe(true);
});
