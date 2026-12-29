import { chromium as playwrightChromium, type Browser } from "playwright-core";
import { MAX_CONCURRENT_SCANS, SCAN_SLOT_WAIT_MS } from "./ua.js";

export { MAX_CONCURRENT_SCANS, SCAN_SLOT_WAIT_MS };

export interface LaunchGate {
  getBrowser: () => Promise<Browser>;
  peek: () => Browser | undefined;
  reset: () => void;
}

function isBusyError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /ETXTBSY|text file busy/i.test(message);
}

export function createLaunchGate(launchFn: () => Promise<Browser>): LaunchGate {
  let browser: Browser | undefined;
  let inflight: Promise<Browser> | undefined;

  const launchOnce = async (): Promise<Browser> => {
    try {
      return await launchFn();
    } catch (err) {
      if (!isBusyError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return launchFn();
    }
  };

  return {
    async getBrowser() {
      if (browser?.isConnected()) return browser;
      if (!inflight) {
        inflight = launchOnce()
          .then((launched) => {
            browser = launched;
            return launched;
          })
          .finally(() => {
            inflight = undefined;
          });
      }
      return inflight;
    },
    peek() {
      return browser;
    },
    reset() {
      browser = undefined;
      inflight = undefined;
    },
  };
}

export function isServerlessRuntime(): boolean {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

let executablePathPromise: Promise<string> | undefined;

async function vercelExecutablePath(): Promise<string> {
  if (!executablePathPromise) {
    executablePathPromise = (async () => {
      const sparticuz = await import("@sparticuz/chromium");
      const chromium = sparticuz.default;
      chromium.setGraphicsMode = false;
      return chromium.executablePath();
    })().catch((err) => {
      executablePathPromise = undefined;
      throw err;
    });
  }
  return executablePathPromise;
}

async function launchFreshBrowser(): Promise<Browser> {
  if (!isServerlessRuntime()) {
    return playwrightChromium.launch({
      headless: true,
      args: ["--disable-dev-shm-usage"],
    });
  }

  const sparticuz = await import("@sparticuz/chromium");
  const chromium = sparticuz.default;
  chromium.setGraphicsMode = false;
  return playwrightChromium.launch({
    args: [...chromium.args, "--disable-dev-shm-usage"],
    executablePath: await vercelExecutablePath(),
    headless: true,
  });
}

const sharedGate = createLaunchGate(launchFreshBrowser);

export async function launchScanBrowser(): Promise<Browser> {
  return sharedGate.getBrowser();
}

export function resetScanBrowserGate(): void {
  sharedGate.reset();
  executablePathPromise = undefined;
}

export async function closeScanBrowser(): Promise<void> {
  const browser = sharedGate.peek();
  if (browser) await browser.close().catch(() => undefined);
  resetScanBrowserGate();
}

let activeScans = 0;

export function tryAcquireScanSlot(): boolean {
  if (activeScans >= MAX_CONCURRENT_SCANS) return false;
  activeScans += 1;
  return true;
}

export async function acquireScanSlot(waitMs = SCAN_SLOT_WAIT_MS): Promise<boolean> {
  if (tryAcquireScanSlot()) return true;
  const deadline = Date.now() + Math.max(0, waitMs);
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (tryAcquireScanSlot()) return true;
  }
  return false;
}

export function releaseScanSlot(): void {
  activeScans = Math.max(0, activeScans - 1);
}

export function resetScanSlots(): void {
  activeScans = 0;
}

export function activeScanCount(): number {
  return activeScans;
}
