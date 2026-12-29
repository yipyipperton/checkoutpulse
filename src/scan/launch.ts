import { chromium as playwrightChromium, type Browser } from "playwright-core";

export async function launchScanBrowser(): Promise<Browser> {
  const onVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (!onVercel) {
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
    executablePath: await chromium.executablePath(),
    headless: true,
  });
}
