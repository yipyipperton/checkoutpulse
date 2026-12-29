import { spawn } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const samples = join(root, "samples");

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", cwd: root, ...opts });
    child.on("exit", (code) => (code === 0 || code === 2 ? resolve(code) : reject(new Error(`${cmd} exited ${code}`))));
  });
}

async function waitForHealth() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch("http://127.0.0.1:4173/health");
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Fixture store did not become healthy");
}

const fixture = spawn("node", ["dist/cli/index.js", "fixture"], { cwd: root, stdio: "inherit" });
try {
  await waitForHealth();
  await rm(samples, { recursive: true, force: true });
  await mkdir(samples, { recursive: true });

  const runs = [
    { name: "healthy", fail: "", viewport: "both" },
    { name: "broken-add-to-cart", fail: "broken_add_to_cart", viewport: "desktop" },
    { name: "js-error-checkout", fail: "js_error_checkout", viewport: "desktop" },
    { name: "shipping-api-500", fail: "shipping_api_500", viewport: "desktop" },
    { name: "coupon-silent-fail", fail: "coupon_silent_fail", viewport: "desktop" },
    { name: "mobile-overlay", fail: "mobile_overlay", viewport: "both" },
    { name: "slow-payment", fail: "slow_payment", viewport: "desktop" },
    { name: "price-mismatch", fail: "price_mismatch", viewport: "desktop" },
  ];

  for (const item of runs) {
    const url = item.fail
      ? `http://127.0.0.1:4173/products/aurora-mug?fail=${item.fail}`
      : "http://127.0.0.1:4173/products/aurora-mug";
    const out = join(samples, item.name);
    await run("node", [
      "dist/cli/index.js",
      "audit",
      "--url",
      url,
      "--adapter",
      "fixture",
      "--coupon",
      "PULSE10",
      "--viewport",
      item.viewport,
      "--out",
      out,
      "--no-video",
    ]);
  }

  await cp(join(samples, "healthy", "report.html"), join(samples, "index.html"));
  process.stdout.write("Sample reports written from real fixture audits.\n");
} finally {
  fixture.kill("SIGTERM");
}
