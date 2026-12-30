import { assertPublicScanUrl } from "../safety/ssrf.js";
import { acquireScanSlot, releaseScanSlot } from "./launch.js";
import { checkRateLimit, clientIp } from "./ratelimit.js";
import { runQuickScan, shapeScanReport } from "./runner.js";
import { SCAN_MIN_BUDGET_MS, SCAN_PLATFORM_LIMIT_MS, SCAN_TOTAL_BUDGET_MS } from "./ua.js";

export interface ScanHandlerOptions {
  allowLoopback?: boolean;
}

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}

export async function handleScanRequest(request: Request, options: ScanHandlerOptions = {}): Promise<Response> {
  if (request.method === "GET") {
    return json({
      ok: true,
      mode: "quick_scan",
      message: "POST a JSON body with { url }. The public scan stops at checkout and never places an order.",
    });
  }
  if (request.method !== "POST") {
    return json({ error: "Use POST with a store URL." }, 405);
  }

  let body: { url?: string };
  try {
    body = (await request.json()) as { url?: string };
  } catch {
    return json({ error: "Send JSON with a url field." }, 400);
  }
  if (!body.url || typeof body.url !== "string") {
    return json({ error: "Paste a store or product URL." }, 400);
  }

  const allowLoopback = Boolean(options.allowLoopback) && !process.env.VERCEL;
  let target: URL;
  try {
    target = await assertPublicScanUrl(body.url, { allowLoopback });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Invalid URL." }, 400);
  }

  const requestStarted = Date.now();
  const ip = clientIp(request.headers);
  const limited = checkRateLimit(ip, target.hostname);
  if (!limited.ok) {
    return json({ error: limited.reason }, 429, { "retry-after": String(limited.retryAfterSec) });
  }

  if (!(await acquireScanSlot())) {
    return json({ error: "The scanner is busy. Retry in a few seconds." }, 429, { "retry-after": "5" });
  }

  try {
    const remaining = SCAN_PLATFORM_LIMIT_MS - (Date.now() - requestStarted) - 5_000;
    const report = shapeScanReport(
      await runQuickScan({
        url: target.toString(),
        allowLoopback,
        viewports: ["desktop", "mobile"],
        totalBudgetMs: Math.min(SCAN_TOTAL_BUDGET_MS, Math.max(SCAN_MIN_BUDGET_MS, remaining)),
      }),
    );
    const payload = JSON.stringify(report);
    if (payload.length > 4_000_000) {
      for (const viewport of report.viewports) {
        for (const step of viewport.steps) delete step.screenshotJpeg;
      }
      report.notes.push("Screenshots were omitted because the report was too large to return.");
    }
    return json(report);
  } catch (err) {
    return json(
      {
        error: err instanceof Error ? err.message : "The scan failed.",
        partial: true,
      },
      500,
    );
  } finally {
    releaseScanSlot();
  }
}
