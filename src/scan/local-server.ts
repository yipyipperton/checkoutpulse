import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { handleScanRequest } from "./handler.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
};

export async function startLocalScanServer(
  port = Number(process.env.CHECKOUTPULSE_SCAN_PORT ?? 4175),
  siteRoot = resolve("site-dist"),
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
      if (url.pathname === "/api/scan") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (typeof value === "string") headers.set(key, value);
        }
        const request = new Request(`http://127.0.0.1:${port}/api/scan`, {
          method: req.method,
          headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
        });
        const response = await handleScanRequest(request, { allowLoopback: true });
        const outHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
        res.writeHead(response.status, outHeaders);
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }

      let filePath = join(siteRoot, url.pathname === "/" ? "index.html" : url.pathname);
      try {
        const info = await stat(filePath);
        if (info.isDirectory()) filePath = join(filePath, "index.html");
      } catch {
        if (!extname(filePath)) {
          try {
            await stat(`${filePath}.html`);
            filePath = `${filePath}.html`;
          } catch {
            filePath = join(siteRoot, "index.html");
          }
        }
      }
      const body = await readFile(filePath);
      res.writeHead(200, { "content-type": TYPES[extname(filePath)] ?? "application/octet-stream" });
      res.end(body);
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(err instanceof Error ? err.message : "Local scan server error");
    }
  });

  await new Promise<void>((resolveListen, reject) => {
    server.listen(port, "127.0.0.1", () => resolveListen());
    server.on("error", reject);
  });

  return {
    port,
    close: () =>
      new Promise((resolveClose, reject) => {
        server.close((err) => (err ? reject(err) : resolveClose()));
      }),
  };
}

const entry = process.argv[1] ?? "";
if (entry.endsWith("scan/local-server.js") || entry.endsWith("scan/local-server.ts")) {
  startLocalScanServer().then(({ port }) => {
    process.stdout.write(`CheckoutPulse local scan site at http://127.0.0.1:${port}\n`);
  });
}
