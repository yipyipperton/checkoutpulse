import { expect, test } from "@playwright/test";
import { startFixtureServer } from "../../src/fixture/server.js";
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
  expect(report.issues.some((issue) => /bot protection/i.test(issue.message))).toBe(true);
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
  expect(report.notes.some((note) => /partial report|time budget|ran out of time/i.test(note))).toBe(true);
  expect(report.viewports[0]?.steps.some((step) => step.status === "inconclusive" || /ran out of time/i.test(step.error ?? ""))).toBe(
    true,
  );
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
