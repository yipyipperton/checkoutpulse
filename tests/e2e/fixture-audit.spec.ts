import { expect, test } from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfig } from "../../src/config.js";
import { runAudit } from "../../src/engine/runner.js";
import { writeReport } from "../../src/report/write.js";
import type { FixtureFailureMode, StepId } from "../../src/types.js";

const BASE = "http://127.0.0.1:4173/products/aurora-mug";

async function audit(fail?: FixtureFailureMode, viewport: "desktop" | "mobile" | "both" = "both") {
  const outDir = await mkdtemp(join(tmpdir(), "checkoutpulse-"));
  const url = fail ? `${BASE}?fail=${fail}` : BASE;
  const config = defaultConfig({
    url,
    adapter: "fixture",
    coupon: "PULSE10",
    outDir,
    viewports: viewport === "both" ? ["desktop", "mobile"] : [viewport],
    recordTrace: false,
    recordVideo: false,
    rateLimitMs: 0,
  });
  const report = await runAudit(config);
  await writeReport(report, outDir);
  return report;
}

function failedStep(report: Awaited<ReturnType<typeof audit>>, viewport: "desktop" | "mobile"): StepId | undefined {
  return report.viewports.find((v) => v.viewport.name === viewport)?.steps.find((s) => s.status === "failed" || s.status === "blocked")?.id;
}

test("healthy fixture checkout passes on desktop and mobile", async () => {
  const report = await audit();
  expect(report.status).toBe("passed");
  for (const viewport of report.viewports) {
    expect(viewport.status).toBe("passed");
    expect(viewport.steps.find((s) => s.id === "confirmation")?.status).toBe("passed");
  }
});

const cases: { mode: FixtureFailureMode; step: StepId; viewport?: "desktop" | "mobile" }[] = [
  { mode: "broken_add_to_cart", step: "add_to_cart" },
  { mode: "js_error_checkout", step: "start_checkout" },
  { mode: "shipping_api_500", step: "fill_contact_shipping" },
  { mode: "coupon_silent_fail", step: "apply_coupon" },
  { mode: "mobile_overlay", step: "pay", viewport: "mobile" },
  { mode: "price_mismatch", step: "check_shipping_tax" },
];

for (const item of cases) {
  test(`detects ${item.mode} at ${item.step}`, async () => {
    const report = await audit(item.mode, item.viewport ?? "desktop");
    expect(report.status).toBe("failed");
    expect(failedStep(report, item.viewport ?? "desktop")).toBe(item.step);
    const step = report.viewports
      .find((v) => v.viewport.name === (item.viewport ?? "desktop"))
      ?.steps.find((s) => s.id === item.step);
    expect(step?.error ?? "").not.toMatch(/timed out/i);
  });
}

test("detects slow_payment on the pay step", async () => {
  const report = await audit("slow_payment", "desktop");
  const pay = report.viewports[0]?.steps.find((s) => s.id === "pay");
  expect(pay).toBeTruthy();
  expect(pay!.durationMs).toBeGreaterThan(pay!.slowMs);
  expect(pay!.findings.some((f) => f.check === "slow_step")).toBe(true);
});

test("mobile overlay does not block desktop pay", async () => {
  const report = await audit("mobile_overlay", "desktop");
  expect(report.viewports[0]?.steps.find((s) => s.id === "pay")?.status).toBe("passed");
});
