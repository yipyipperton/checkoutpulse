import { expect, test } from "@playwright/test";
import { runQuickScan } from "../../src/scan/runner.js";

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
