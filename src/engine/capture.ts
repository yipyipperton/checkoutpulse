import type { BrowserContext, Page } from "playwright";
import type { ConsoleIssue, NetworkFailure } from "../types.js";

export interface CaptureBucket {
  consoleErrors: ConsoleIssue[];
  failedRequests: NetworkFailure[];
  httpErrors: NetworkFailure[];
}

export function attachCapture(page: Page): CaptureBucket {
  const bucket: CaptureBucket = { consoleErrors: [], failedRequests: [], httpErrors: [] };

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      bucket.consoleErrors.push({
        type: msg.type(),
        text: msg.text(),
        location: msg.location()?.url,
      });
    }
  });

  page.on("pageerror", (err) => {
    bucket.consoleErrors.push({ type: "pageerror", text: err.message });
  });

  page.on("requestfailed", (req) => {
    bucket.failedRequests.push({
      url: req.url(),
      method: req.method(),
      errorText: req.failure()?.errorText,
      resourceType: req.resourceType(),
    });
  });

  page.on("response", (res) => {
    const status = res.status();
    if (status >= 400) {
      bucket.httpErrors.push({
        url: res.url(),
        method: res.request().method(),
        status,
        resourceType: res.request().resourceType(),
      });
    }
  });

  return bucket;
}

export function sliceBucket(bucket: CaptureBucket, marks: { console: number; failed: number; http: number }): CaptureBucket {
  return {
    consoleErrors: bucket.consoleErrors.slice(marks.console),
    failedRequests: bucket.failedRequests.slice(marks.failed),
    httpErrors: bucket.httpErrors.slice(marks.http),
  };
}

export function markBucket(bucket: CaptureBucket): { console: number; failed: number; http: number } {
  return {
    console: bucket.consoleErrors.length,
    failed: bucket.failedRequests.length,
    http: bucket.httpErrors.length,
  };
}

export async function startTrace(context: BrowserContext, enabled: boolean): Promise<void> {
  if (!enabled) return;
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false });
}
