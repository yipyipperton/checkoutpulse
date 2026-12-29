import { createServer } from "node:http";
import { readFile, mkdir, copyFile } from "node:fs/promises";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { resolveSiteFile } from "./site-samples.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "site-dist");
const docs = join(root, "docs", "screenshots");
const artifacts = "/opt/cursor/artifacts";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

function serve() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const abs = await resolveSiteFile(site, url.pathname);
    try {
      if (!abs) throw new Error("missing");
      const data = await readFile(abs);
      res.writeHead(200, { "content-type": TYPES[extname(abs)] ?? "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  return new Promise((resolve) => {
    server.listen(4180, "127.0.0.1", () => resolve(server));
  });
}

async function shot(page, url, path, viewport) {
  await page.setViewportSize(viewport);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto(url, { waitUntil: "networkidle" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  await page.screenshot({ path, fullPage: true });
  return { errors, overflow };
}

await mkdir(docs, { recursive: true });
await mkdir(artifacts, { recursive: true });
const server = await serve();
const browser = await chromium.launch();
const page = await browser.newPage();

const landingDesktop = await shot(page, "http://127.0.0.1:4180/", join(docs, "landing-desktop.png"), { width: 1280, height: 800 });
const landingMobile = await shot(page, "http://127.0.0.1:4180/", join(docs, "landing-mobile.png"), { width: 390, height: 844 });

const reportPage = await browser.newPage();
const reportDesktop = await shot(
  reportPage,
  "http://127.0.0.1:4180/samples/healthy/report",
  join(docs, "report-desktop.png"),
  { width: 1280, height: 800 },
);
const reportMobile = await shot(
  reportPage,
  "http://127.0.0.1:4180/samples/price-mismatch/report",
  join(docs, "report-mobile.png"),
  { width: 390, height: 844 },
);

await browser.close();
server.close();

for (const file of ["landing-desktop.png", "landing-mobile.png", "report-desktop.png", "report-mobile.png"]) {
  await copyFile(join(docs, file), join(artifacts, file));
}

const problems = [
  ["landing desktop", landingDesktop],
  ["landing mobile", landingMobile],
  ["report desktop", reportDesktop],
  ["report mobile", reportMobile],
];
for (const [name, result] of problems) {
  process.stdout.write(`${name}: overflow=${result.overflow} consoleErrors=${result.errors.length}\n`);
  if (result.errors.length) process.stdout.write(result.errors.join("\n") + "\n");
}
