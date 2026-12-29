import { expect, test } from "@playwright/test";
import { defaultConfig } from "../../src/config.js";
import { runAudit } from "../../src/engine/runner.js";

test("refuses a public URL without --authorized", async () => {
  await expect(
    runAudit(
      defaultConfig({
        url: "https://example.com/products/mug",
        authorized: false,
        outDir: "/tmp/checkoutpulse-unauth",
        viewports: ["desktop"],
        recordTrace: false,
        recordVideo: false,
      }),
    ),
  ).rejects.toThrow(/authorized/i);
});

test("stops on a fixture CAPTCHA page", async () => {
  const report = await runAudit(
    defaultConfig({
      url: "http://127.0.0.1:4173/captcha",
      adapter: "generic",
      outDir: "/tmp/checkoutpulse-captcha",
      viewports: ["desktop"],
      recordTrace: false,
      recordVideo: false,
      productPath: "/captcha",
    }),
  );
  expect(report.status).toBe("blocked");
  expect(report.viewports[0]?.findings.some((f) => f.check === "captcha_blocker")).toBe(true);
});
