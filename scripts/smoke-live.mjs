const endpoint = process.env.CHECKOUTPULSE_SCAN_URL || "https://checkoutpulse.vercel.app/api/scan";
const target = process.argv[2];

if (!target) {
  console.error("Usage: npm run smoke:live -- <store-url>");
  process.exit(1);
}

const started = Date.now();
const response = await fetch(endpoint, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: target }),
});
const text = await response.text();
let report;
try {
  report = JSON.parse(text);
} catch {
  console.error(`HTTP ${response.status} after ${Date.now() - started} ms`);
  console.error(text.slice(0, 500));
  process.exit(1);
}

console.log(`HTTP ${response.status}  ${Date.now() - started} ms  ${report.status ?? "error"}  ${report.platform ?? ""}`);
if (report.error) console.log(`error: ${report.error}`);
console.log(`checkout: ${report.checkoutReached ? "reached" : "not reached"}  mobile: ${report.mobile?.ran ? report.mobile.status : report.mobile?.reason ?? "n/a"}`);

for (const viewport of report.viewports ?? []) {
  console.log(`\n${viewport.viewport} ${viewport.width}x${viewport.height} ${viewport.skipped ? "skipped" : viewport.status}`);
  if (viewport.skipReason) console.log(`  ${viewport.skipReason}`);
  for (const step of viewport.steps ?? []) {
    const extra = step.error ? `  ${step.error}` : "";
    console.log(`  ${step.status.padEnd(13)} ${step.id.padEnd(14)} ${String(step.durationMs).padStart(6)} ms${extra}`);
  }
}

if (Array.isArray(report.issues) && report.issues.length > 0) {
  console.log("\nissues");
  for (const issue of report.issues.slice(0, 8)) {
    console.log(`  ${issue.severity.padEnd(8)} ${issue.check.padEnd(18)} ${issue.message}`);
  }
}

if (!response.ok) process.exit(1);
