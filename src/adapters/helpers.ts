import type { Locator, Page } from "playwright";
import { parseMoneyToCents } from "../money.js";

export async function firstVisible(page: Page, selectors: string[], timeoutMs = 1500): Promise<Locator | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const selector of selectors) {
      const loc = page.locator(selector).first();
      if (await loc.isVisible().catch(() => false)) return loc;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return undefined;
}

export async function clickFirst(page: Page, selectors: string[], timeoutMs = 4000): Promise<void> {
  const loc = await firstVisible(page, selectors, timeoutMs);
  if (!loc) {
    throw new Error(`Could not find a visible control matching: ${selectors.join(" | ")}`);
  }
  await loc.click();
}

export async function fillFirst(page: Page, selectors: string[], value: string): Promise<boolean> {
  const loc = await firstVisible(page, selectors, 2500);
  if (!loc) return false;
  await loc.fill(value);
  return true;
}

export async function textFrom(page: Page, selectors: string[]): Promise<string | undefined> {
  for (const selector of selectors) {
    const loc = page.locator(selector).first();
    if (await loc.count()) {
      const text = (await loc.innerText({ timeout: 1500 }).catch(() => "")) || (await loc.textContent({ timeout: 1500 }).catch(() => "")) || "";
      if (text.trim()) return text.trim();
    }
  }
  return undefined;
}

export async function moneyFrom(page: Page, selectors: string[]): Promise<number | undefined> {
  return parseMoneyToCents(await textFrom(page, selectors));
}

export function preserveQuery(target: URL, path: string): string {
  const next = new URL(path, target.origin);
  target.searchParams.forEach((value, key) => next.searchParams.set(key, value));
  return next.toString();
}

export async function waitForDomChange(page: Page, before: string, timeoutMs: number): Promise<boolean> {
  try {
    await page.waitForFunction(
      (prev) => document.body && document.body.innerHTML !== prev,
      before,
      { timeout: timeoutMs },
    );
    return true;
  } catch {
    return false;
  }
}

export async function snapshotDom(page: Page): Promise<string> {
  return page.evaluate(() => document.body?.innerHTML ?? "");
}
