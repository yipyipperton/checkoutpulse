import { resolve } from "node:path";
import {
  DEFAULT_BUDGETS,
  DEFAULT_TEST_CARD,
  type AdapterId,
  type AuditConfig,
  type StepBudget,
  type StepId,
  type ViewportName,
} from "./types.js";

export function defaultConfig(partial: Partial<AuditConfig> & { url: string }): AuditConfig {
  return {
    url: partial.url,
    adapter: partial.adapter ?? "auto",
    authorized: partial.authorized ?? false,
    respectRobots: partial.respectRobots ?? true,
    coupon: partial.coupon,
    outDir: resolve(partial.outDir ?? process.env.CHECKOUTPULSE_OUT ?? "./reports/latest"),
    headed: partial.headed ?? false,
    viewports: partial.viewports ?? ["desktop", "mobile"],
    budgets: partial.budgets ?? {},
    rateLimitMs: partial.rateLimitMs ?? 150,
    recordTrace: partial.recordTrace ?? true,
    recordVideo: partial.recordVideo ?? true,
    productPath: partial.productPath,
    testCard: partial.testCard ?? DEFAULT_TEST_CARD,
  };
}

export function budgetFor(config: AuditConfig, step: StepId): StepBudget {
  return { ...DEFAULT_BUDGETS[step], ...config.budgets[step] };
}

export function parseAdapter(value: string | undefined): AdapterId | "auto" {
  if (!value || value === "auto") return "auto";
  if (value === "fixture" || value === "shopify" || value === "woocommerce" || value === "generic") return value;
  throw new Error(`Unknown adapter '${value}'. Use auto, fixture, shopify, woocommerce, or generic.`);
}

export function parseViewports(value: string | undefined): ViewportName[] {
  if (!value || value === "both") return ["desktop", "mobile"];
  if (value === "desktop" || value === "mobile") return [value];
  throw new Error("Viewport must be desktop, mobile, or both.");
}
