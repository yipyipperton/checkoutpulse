import type { Page } from "playwright-core";
import { hostIsSafeForScan } from "../safety/ssrf.js";
import { partitionNetworkEvidence } from "./classify.js";
import type { ScanIssue, ScanStepId, ScanViewport } from "./types.js";

let issueSeq = 0;

export function resetScanIssues(): void {
  issueSeq = 0;
}

function issue(partial: Omit<ScanIssue, "id">): ScanIssue {
  issueSeq += 1;
  return { id: `s${issueSeq}`, ...partial };
}

export async function inspectVisitedPage(
  page: Page,
  stepId: ScanStepId,
  viewport: ScanViewport,
  allowLoopback = false,
): Promise<ScanIssue[]> {
  const issues: ScanIssue[] = [];
  const pageUrl = page.url();

  const brokenImages = await page
    .evaluate(() =>
      Array.from(document.images)
        .filter((img) => img.src && img.complete && img.naturalWidth === 0)
        .map((img) => img.src)
        .slice(0, 8),
    )
    .catch(() => [] as string[]);
  if (brokenImages.length > 0) {
    issues.push(
      issue({
        check: "broken_image",
        severity: "warning",
        stepId,
        viewport,
        message: `${brokenImages.length} image(s) on this page appear broken.`,
        probableCause: "The image URL may be missing, blocked, or returning an error. This is a likely cause, not a confirmed one.",
        suggestedFix: ["Open the image URL directly.", "Check CDN and theme asset paths."],
        evidence: brokenImages,
      }),
    );
  }

  const mixed = await page
    .evaluate(() => {
      if (location.protocol !== "https:") return [] as string[];
      const urls: string[] = [];
      for (const el of Array.from(document.querySelectorAll("[src],[href]"))) {
        const value = (el as HTMLImageElement).src || (el as HTMLAnchorElement).href;
        if (value?.startsWith("http://")) urls.push(value);
      }
      return urls.slice(0, 8);
    })
    .catch(() => [] as string[]);
  if (mixed.length > 0) {
    issues.push(
      issue({
        check: "mixed_content",
        severity: "warning",
        stepId,
        viewport,
        message: "This HTTPS page references HTTP resources.",
        probableCause: "Mixed content can be blocked by the browser and leave buttons or media unloaded.",
        suggestedFix: ["Serve images, scripts, and styles over HTTPS.", "Update hard-coded http:// asset URLs."],
        evidence: mixed,
      }),
    );
  }

  const sampleLinks = await page
    .evaluate(() => {
      const seen = new Set<string>();
      const hrefs: string[] = [];
      for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
        const href = (anchor as HTMLAnchorElement).href.split("#")[0] ?? "";
        if (!href.startsWith(location.origin) || seen.has(href)) continue;
        seen.add(href);
        hrefs.push(href);
        if (hrefs.length >= 3) break;
      }
      return hrefs;
    })
    .catch(() => [] as string[]);

  for (const href of sampleLinks) {
    try {
      const link = new URL(href);
      if (!(await hostIsSafeForScan(link.hostname, allowLoopback))) continue;
      let res = await page.request.fetch(href, { method: "HEAD", timeout: 1500, maxRedirects: 3 });
      if (res.status() === 405 || res.status() === 404 || res.status() === 501) {
        res = await page.request.fetch(href, { method: "GET", timeout: 1500, maxRedirects: 3 });
      }
      if (res.status() >= 400) {
        issues.push(
          issue({
            check: "broken_link",
            severity: "warning",
            stepId,
            viewport,
            message: `A same-origin link returned HTTP ${res.status()}.`,
            probableCause: "The linked page may have moved or the route may be unpublished.",
            suggestedFix: ["Open the link from the scanned page.", "Fix or redirect the missing route."],
            evidence: [`${res.status()} ${href}`],
          }),
        );
      }
    } catch {
      // Link checks are best-effort and must not fail the scan.
    }
  }

  void pageUrl;
  return issues;
}

export function networkIssues(
  stepId: ScanStepId,
  viewport: ScanViewport,
  consoleErrors: string[],
  httpErrors: string[],
  failedRequests: string[],
  durationMs: number,
  slowMs: number,
  storeHost = "",
): ScanIssue[] {
  const issues: ScanIssue[] = [];
  const consoleSplit = partitionNetworkEvidence(consoleErrors, storeHost);
  const httpSplit = partitionNetworkEvidence(httpErrors, storeHost);
  const failedSplit = partitionNetworkEvidence(failedRequests, storeHost);
  if (consoleSplit.firstParty.length > 0) {
    issues.push(
      issue({
        check: "js_error",
        severity: "error",
        stepId,
        viewport,
        message: `${consoleSplit.firstParty.length} JavaScript error(s) appeared during this step.`,
        probableCause: "A storefront or app script may have thrown. Checkout controls can fail after an uncaught error.",
        suggestedFix: ["Reproduce the same page with DevTools open.", "Check recent theme or app changes."],
        evidence: consoleSplit.firstParty.slice(0, 6),
      }),
    );
  }
  if (httpSplit.firstParty.length > 0) {
    issues.push(
      issue({
        check: "http_error",
        severity: "error",
        stepId,
        viewport,
        message: `${httpSplit.firstParty.length} HTTP error response(s) were recorded.`,
        probableCause: "A cart, asset, or checkout request may be failing. The exact service is not confirmed from the status alone.",
        suggestedFix: ["Inspect the failing URL and status.", "Check server logs for that route."],
        evidence: httpSplit.firstParty.slice(0, 8),
      }),
    );
  }
  if (failedSplit.firstParty.length > 0) {
    issues.push(
      issue({
        check: "failed_request",
        severity: "warning",
        stepId,
        viewport,
        message: `${failedSplit.firstParty.length} request(s) failed before a response arrived.`,
        probableCause: "The request may have timed out, been blocked, or been aborted during navigation.",
        suggestedFix: ["Retry the scan.", "Check third-party scripts and firewall rules."],
        evidence: failedSplit.firstParty.slice(0, 8),
      }),
    );
  }
  const noise = [...consoleSplit.thirdPartyNoise, ...httpSplit.thirdPartyNoise, ...failedSplit.thirdPartyNoise];
  if (noise.length > 0) {
    issues.push(
      issue({
        check: "third_party_noise",
        severity: "info",
        stepId,
        viewport,
        message: `${noise.length} third-party request or console message(s) looked like normal storefront noise.`,
        probableCause: "Embedded apps such as Shop Pay often produce CSP or 403 messages that shoppers do not see as checkout failures.",
        suggestedFix: ["Ignore these unless the same error appears on the store's own domain."],
        evidence: noise.slice(0, 8),
      }),
    );
  }
  if (durationMs > slowMs) {
    issues.push(
      issue({
        check: "slow_page",
        severity: "warning",
        stepId,
        viewport,
        message: `This step took ${durationMs} ms, above the ${slowMs} ms budget.`,
        probableCause: "The page or a dependent request may be slow. Shoppers on weaker devices may abandon here.",
        suggestedFix: ["Profile the slow request.", "Compare desktop and mobile timings."],
        evidence: [`durationMs=${durationMs}`],
      }),
    );
  }
  return issues;
}

export function blockedIssue(message: string, viewport: ScanViewport | "all"): ScanIssue {
  return issue({
    check: "bot_protection",
    severity: "error",
    stepId: "scan",
    viewport,
    message,
    probableCause: "The store presented a CAPTCHA or bot challenge. CheckoutPulse does not bypass those checks.",
    suggestedFix: ["Open the store in a normal browser.", "If you own the store, use the authorized CLI audit on a staging environment."],
    evidence: [message],
  });
}

export function robotsStopIssue(message: string, viewport: ScanViewport | "all"): ScanIssue {
  return issue({
    check: "robots_disallow",
    severity: "info",
    stepId: "scan",
    viewport,
    message,
    probableCause: "The store's robots.txt asks automated tools not to visit the cart or checkout. This is an informational stop, not a store failure.",
    suggestedFix: ["Store owners can run the full checkout audit with the CLI.", "A later policy option may change how cart and checkout paths are handled."],
    evidence: [message],
  });
}

export function inconclusiveIssue(message: string, stepId: ScanStepId, viewport: ScanViewport): ScanIssue {
  return issue({
    check: "inconclusive",
    severity: "info",
    stepId,
    viewport,
    message,
    probableCause: "CheckoutPulse could not finish this step. That is a scanner limit or an unrecognized control, not a confirmed store failure.",
    suggestedFix: ["Open the same page in a normal browser.", "If you own the store, run the authorized CLI audit."],
    evidence: [message],
  });
}
