import type { Page } from "playwright-core";
import { hostIsSafeForScan } from "../safety/ssrf.js";
import { isAccountOrAuthLink, type AbortLog } from "./abort-log.js";
import { isBenignThirdPartyNoise, partitionNetworkEvidence } from "./classify.js";
import { collectMixedContent, mixedContentFromConsole, type MixedContentCandidate } from "./mixed-content.js";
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
  abortLog?: AbortLog,
  storeHost = "",
  options: { checkLinks?: boolean } = {},
): Promise<ScanIssue[]> {
  const issues: ScanIssue[] = [];

  const brokenImages = await page
    .evaluate(() =>
      Array.from(document.images)
        .filter((img) => img.src && img.complete && img.naturalWidth === 0)
        .map((img) => img.src)
        .slice(0, 8),
    )
    .catch(() => [] as string[]);
  const realBroken = brokenImages.filter(
    (src) => !abortLog?.has(src) && !(storeHost && isBenignThirdPartyNoise(src, storeHost)),
  );
  const productBroken = realBroken.filter((src) => /product|pdp|featured|gallery/i.test(src) || (storeHost && src.includes(storeHost) && /\/products?\//i.test(src)));
  const otherBroken = realBroken.filter((src) => !productBroken.includes(src));
  if (productBroken.length > 0) {
    issues.push(
      issue({
        check: "broken_image",
        severity: "warning",
        stepId,
        viewport,
        message: `${productBroken.length} image(s) on this page appear broken.`,
        probableCause: "The image URL may be missing, blocked, or returning an error. This is a likely cause, not a confirmed one.",
        suggestedFix: ["Open the image URL directly.", "Check CDN and theme asset paths."],
        evidence: productBroken,
      }),
    );
  }
  if (otherBroken.length > 0) {
    issues.push(
      issue({
        check: "broken_image",
        severity: "info",
        stepId,
        viewport,
        message: `${otherBroken.length} non-product image(s) looked missing or malformed.`,
        probableCause: "Theme icons, tracking pixels, and third-party images often 404 without affecting checkout.",
        suggestedFix: ["Ignore these unless a main product image is missing."],
        evidence: otherBroken,
      }),
    );
  }

  const mixedCandidates = await page
    .evaluate(() => {
      if (location.protocol !== "https:") return [] as MixedContentCandidate[];
      return Array.from(document.querySelectorAll("script,img,iframe,source,video,audio,embed,object,track,link,input"))
        .map((el) => ({
          tagName: el.tagName,
          rel: (el as HTMLLinkElement).rel,
          src: (el as HTMLImageElement).src || (el as HTMLScriptElement).src || undefined,
          href: (el as HTMLLinkElement).href || undefined,
        }))
        .slice(0, 40);
    })
    .catch(() => [] as MixedContentCandidate[]);
  const mixed = collectMixedContent(page.url(), mixedCandidates);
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

  if (options.checkLinks === false) return issues;

  const sampleLinks = await page
    .evaluate(() => {
      const seen = new Set<string>();
      const hrefs: string[] = [];
      for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
        const href = (anchor as HTMLAnchorElement).href.split("#")[0] ?? "";
        if (!href.startsWith(location.origin) || seen.has(href)) continue;
        seen.add(href);
        hrefs.push(href);
        if (hrefs.length >= 4) break;
      }
      return hrefs;
    })
    .catch(() => [] as string[]);

  for (const href of sampleLinks.filter((item) => !isAccountOrAuthLink(item)).slice(0, 1)) {
    try {
      const link = new URL(href);
      if (!(await hostIsSafeForScan(link.hostname, allowLoopback))) continue;
      let res = await page.request.fetch(href, { method: "HEAD", timeout: 250, maxRedirects: 1 });
      if (res.status() === 405 || res.status() === 501) {
        res = await page.request.fetch(href, { method: "GET", timeout: 250, maxRedirects: 1 });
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
  abortLog?: AbortLog,
  countSlow = true,
): ScanIssue[] {
  const issues: ScanIssue[] = [];
  const clean = (entries: string[]) =>
    entries.filter(
      (entry) =>
        !abortLog?.matchesText(entry) &&
        !/Blocked script execution in ['"]about:blank|__cpRecordConsent|__cpConsent/i.test(entry),
    );
  const mixedConsole = clean(consoleErrors).map(mixedContentFromConsole).filter((value): value is string => Boolean(value));
  const consoleSplit = partitionNetworkEvidence(
    clean(consoleErrors).filter((entry) => !mixedContentFromConsole(entry)),
    storeHost,
  );
  const httpSplit = partitionNetworkEvidence(clean(httpErrors), storeHost);
  const certWarnings = clean(failedRequests).filter((entry) => /ERR_CERT|certificate/i.test(entry));
  const failedSplit = partitionNetworkEvidence(
    clean(failedRequests).filter((entry) => !/ERR_CERT|certificate/i.test(entry)),
    storeHost,
  );
  const certHost = (entry: string) => entry.match(/https?:\/\/([^/\s]+)/i)?.[1]?.toLowerCase();
  const foreignCerts = certWarnings.filter((entry) => {
    const host = certHost(entry);
    return Boolean(host && storeHost && host !== storeHost.toLowerCase());
  });
  const storeCerts = certWarnings.filter((entry) => !foreignCerts.includes(entry));
  if (storeCerts.length > 0) {
    issues.push(
      issue({
        check: "failed_request",
        severity: "error",
        stepId,
        viewport,
        message: `${storeCerts.length} certificate error(s) came from the store host.`,
        probableCause: "The store host presented a certificate the browser rejected.",
        suggestedFix: ["Renew or correct the certificate on the store host."],
        evidence: storeCerts.slice(0, 6),
      }),
    );
  }
  if (foreignCerts.length > 0) {
    issues.push(
      issue({
        check: "failed_request",
        severity: "warning",
        stepId,
        viewport,
        message: `${foreignCerts.length} certificate error(s) came from another host or subdomain.`,
        probableCause: "A related subdomain or third-party host presented a certificate the browser rejected.",
        suggestedFix: ["Check the certificate on that host.", "Keep checkout on the main store host."],
        evidence: foreignCerts.slice(0, 6),
      }),
    );
  }
  if (mixedConsole.length > 0) {
    issues.push(
      issue({
        check: "mixed_content",
        severity: "warning",
        stepId,
        viewport,
        message: "This HTTPS page loaded or blocked an insecure subresource.",
        probableCause: "Mixed content can be blocked by the browser and leave buttons or media unloaded.",
        suggestedFix: ["Serve images, scripts, and styles over HTTPS.", "Update hard-coded http:// asset URLs."],
        evidence: mixedConsole.slice(0, 3),
      }),
    );
  }
  const firstPartyJs = consoleSplit.firstParty.filter((entry) => jsErrorHasFirstPartyStack(entry, storeHost));
  const weakJs = consoleSplit.firstParty.filter((entry) => !jsErrorHasFirstPartyStack(entry, storeHost));
  if (firstPartyJs.length > 0) {
    issues.push(
      issue({
        check: "js_error",
        severity: "error",
        stepId,
        viewport,
        message: `${firstPartyJs.length} JavaScript error(s) appeared during this step.`,
        probableCause: "A storefront or app script may have thrown. Checkout controls can fail after an uncaught error.",
        suggestedFix: ["Reproduce the same page with DevTools open.", "Check recent theme or app changes."],
        evidence: firstPartyJs.slice(0, 6),
      }),
    );
  }
  if (weakJs.length > 0) {
    issues.push(
      issue({
        check: "js_error",
        severity: "warning",
        stepId,
        viewport,
        message: `${weakJs.length} JavaScript error(s) had no first-party stack or came from a third-party script.`,
        probableCause: "The error may come from an embedded app. It is a warning unless the store's own script is in the stack.",
        suggestedFix: ["Check whether the stack names a first-party script.", "Ignore third-party app errors unless checkout controls fail."],
        evidence: weakJs.slice(0, 6),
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
        message: `${noise.length} request or console message(s) looked like normal storefront or analytics noise.`,
        probableCause: "Tracking pixels, first-party analytics beacons, and embedded apps often produce CSP or 403 messages that shoppers do not see as checkout failures.",
        suggestedFix: ["Ignore these unless a first-party checkout request fails."],
        evidence: noise.slice(0, 8),
      }),
    );
  }
  if (countSlow && durationMs > slowMs) {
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

function checkLabel(check: string): string {
  const labels: Record<string, string> = {
    js_error: "JavaScript error",
    failed_request: "Failed request",
    http_error: "HTTP error",
    broken_image: "Broken image",
    broken_link: "Broken link",
    mixed_content: "Mixed content",
    slow_page: "Slow page",
    third_party_noise: "Third-party noise",
    bot_protection: "Bot protection",
    robots_disallow: "Robots disallow",
    inconclusive: "Inconclusive step",
  };
  return labels[check] ?? check.replaceAll("_", " ");
}

function issueWeight(item: ScanIssue): { total: number; steps: Map<string, number> } {
  const grouped = item.message.match(/appeared (\d+) time/);
  const detail = item.message.match(/\(([^)]+)\)\s*$/);
  if (grouped) {
    const steps = new Map<string, number>();
    if (detail) {
      for (const part of detail[1]!.split(",")) {
        const match = part.trim().match(/^([a-z_]+):(\d+)$/);
        if (match) steps.set(match[1]!, Number(match[2]));
      }
    }
    if (steps.size === 0) steps.set(item.stepId, Number(grouped[1]));
    return { total: Number(grouped[1]), steps };
  }
  const leading = item.message.match(/^(\d+)/);
  const total = leading ? Number(leading[1]) : 1;
  return { total, steps: new Map([[item.stepId, total]]) };
}

export function dedupeIssues(issues: ScanIssue[]): ScanIssue[] {
  const groups = new Map<string, ScanIssue[]>();
  for (const item of issues) {
    const key = `${item.check}|${item.severity}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const severityRank = { error: 0, warning: 1, info: 2 };
  return [...groups.values()]
    .map((group) => {
      const first = group[0]!;
      const stepCounts = new Map<string, number>();
      const evidence: string[] = [];
      let total = 0;
      for (const item of group) {
        const weight = issueWeight(item);
        total += weight.total;
        for (const [step, count] of weight.steps) {
          stepCounts.set(step, (stepCounts.get(step) ?? 0) + count);
        }
        for (const sample of item.evidence) {
          if (!evidence.includes(sample) && evidence.length < 3) evidence.push(sample);
        }
      }
      const counts = [...stepCounts.entries()].map(([step, count]) => `${step}:${count}`).join(", ");
      return issue({
        check: first.check,
        severity: first.severity,
        stepId: first.stepId,
        viewport: group.every((item) => item.viewport === first.viewport) ? first.viewport : "all",
        message: `${checkLabel(first.check)} appeared ${total} time(s) (${counts}).`,
        probableCause: first.probableCause,
        suggestedFix: first.suggestedFix,
        evidence,
      });
    })
    .sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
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

function jsErrorHasFirstPartyStack(entry: string, storeHost: string): boolean {
  if (/web-pixels|web_pixels|shopifycloud\/web-pixels|\/wpm@|sandbox|consent-tracking|trekkie|shop_events|shop-events/i.test(entry)) return false;
  const urls = entry.match(/https?:\/\/[^\s)]+/gi) ?? [];
  if (urls.length === 0) return false;
  return urls.some((url) => {
    try {
      const host = new URL(url).hostname.toLowerCase();
      const store = storeHost.toLowerCase();
      return Boolean(store) && (host === store || host.endsWith(`.${store}`) || store.endsWith(`.${host}`));
    } catch {
      return false;
    }
  });
}

export function consentIssue(message: string, viewport: ScanViewport): ScanIssue {
  return issue({
    check: "consent_dismissed",
    severity: "info",
    stepId: "scan",
    viewport,
    message,
    probableCause: /non-consent popup/i.test(message)
      ? "A marketing or other non-consent popup was covering the page. The scan closed it and recorded it separately from cookie consent."
      : "A cookie or consent banner was covering the page. The scan dismissed it before interacting.",
    suggestedFix: ["No store change is required for the scan itself."],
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
