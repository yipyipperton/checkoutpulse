import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { defaultConfig } from "../config.js";
import { runAudit } from "../engine/runner.js";
import { writeReport } from "../report/write.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".zip": "application/zip",
  ".webm": "video/webm",
};

export async function startUiServer(port = Number(process.env.CHECKOUTPULSE_UI_PORT ?? 4174), reportsRoot = resolve("./reports")): Promise<void> {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
      if (url.pathname === "/" && req.method === "GET") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(uiPage());
        return;
      }
      if (url.pathname === "/api/audit" && req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
          url?: string;
          authorized?: boolean;
          adapter?: string;
          coupon?: string;
        };
        if (!body.url) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "url is required" }));
          return;
        }
        const outDir = join(reportsRoot, `ui-${Date.now()}`);
        const config = defaultConfig({
          url: body.url,
          authorized: Boolean(body.authorized),
          adapter: (body.adapter as "auto") ?? "auto",
          coupon: body.coupon,
          outDir,
          recordVideo: false,
        });
        const report = await runAudit(config);
        await writeReport(report, outDir);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: report.status, outDir, report: "/reports/" + outDir.split("/").pop() + "/report.html" }));
        return;
      }
      if (url.pathname.startsWith("/reports/")) {
        const rel = url.pathname.replace("/reports/", "");
        const abs = resolve(reportsRoot, rel);
        if (!abs.startsWith(reportsRoot)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        const info = await stat(abs).catch(() => undefined);
        if (!info) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        if (info.isDirectory()) {
          const files = await readdir(abs);
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(`<ul>${files.map((f) => `<li><a href="${url.pathname.replace(/\/$/, "")}/${f}">${f}</a></li>`).join("")}</ul>`);
          return;
        }
        const data = await readFile(abs);
        res.writeHead(200, { "content-type": TYPES[extname(abs)] ?? "application/octet-stream" });
        res.end(data);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });

  await new Promise<void>((resolveListen, reject) => {
    server.listen(port, "127.0.0.1", () => resolveListen());
    server.on("error", reject);
  });
  process.stdout.write(`CheckoutPulse UI at http://127.0.0.1:${port}\n`);
}

function uiPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>CheckoutPulse</title>
  <style>
    body { font-family: Georgia, serif; background:#f7f3ee; color:#1c1917; margin:0; }
    main { width:min(640px, calc(100% - 24px)); margin: 32px auto; }
    form, .card { background:white; border:1px solid #e7ddd2; border-radius:16px; padding:16px; display:grid; gap:10px; }
    input, select, button { font: inherit; padding:10px; border-radius:10px; border:1px solid #e7ddd2; }
    button { background:#b4532a; color:white; border:0; }
  </style>
</head>
<body>
  <main>
    <h1>CheckoutPulse</h1>
    <p>Run a local audit. Non-localhost stores require the authorization checkbox.</p>
    <form id="audit-form">
      <label>Store URL <input name="url" required placeholder="http://127.0.0.1:4173/products/aurora-mug" /></label>
      <label>Adapter
        <select name="adapter">
          <option value="auto">auto</option>
          <option value="fixture">fixture</option>
          <option value="generic">generic</option>
          <option value="shopify">shopify</option>
          <option value="woocommerce">woocommerce</option>
        </select>
      </label>
      <label>Coupon <input name="coupon" placeholder="PULSE10" /></label>
      <label><input type="checkbox" name="authorized" /> I own this store or I am authorized to test it</label>
      <button type="submit">Start audit</button>
    </form>
    <p id="status"></p>
  </main>
  <script>
    const form = document.getElementById('audit-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      document.getElementById('status').textContent = 'Running audit…';
      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url: data.get('url'),
          adapter: data.get('adapter'),
          coupon: data.get('coupon') || undefined,
          authorized: data.get('authorized') === 'on'
        })
      });
      const json = await res.json();
      if (!res.ok) {
        document.getElementById('status').textContent = json.error || 'Audit failed';
        return;
      }
      document.getElementById('status').innerHTML = 'Status: ' + json.status + ' · <a href="' + json.report + '">Open report</a>';
    });
  </script>
</body>
</html>`;
}
