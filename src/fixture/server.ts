import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatCents } from "../money.js";
import { isKnownTestPan } from "../safety/payment.js";
import {
  botVerificationPage,
  captchaPage,
  securityCheckpointPage,
  cartPage,
  checkoutPage,
  confirmationPage,
  homePage,
  productPage,
} from "./pages.js";
import { modesFromRequest } from "./modes.js";
import type { FixtureFailureMode } from "../types.js";

const PRODUCT = {
  sku: "aurora-mug",
  title: "Aurora Ceramic Mug",
  priceCents: 2800,
};

interface CartItem {
  sku: string;
  title: string;
  variant: string;
  qty: number;
  priceCents: number;
}

interface Session {
  items: CartItem[];
  coupon?: string;
  discountCents: number;
  shippingCents: number;
  shippingId?: string;
  taxCents: number;
}

const sessions = new Map<string, Session>();
const consentClicks: string[] = [];

function publicDir(): string {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const candidates = [
    join(here, "..", "..", "fixture-store", "public"),
    join(here, "..", "fixture-store", "public"),
  ];
  return candidates[0]!;
}

function cookieId(req: IncomingMessage): string {
  const raw = req.headers.cookie ?? "";
  const match = raw.match(/(?:^|;\s*)nl_sid=([^;]+)/);
  if (match?.[1]) return match[1];
  return `s_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function getSession(id: string): Session {
  let session = sessions.get(id);
  if (!session) {
    session = { items: [], discountCents: 0, shippingCents: 0, taxCents: 0 };
    sessions.set(id, session);
  }
  return session;
}

function subtotal(session: Session): number {
  return session.items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
}

function computeTax(session: Session): number {
  const taxable = Math.max(0, subtotal(session) - session.discountCents + session.shippingCents);
  return Math.round(taxable * 0.08);
}

function cartPayload(session: Session) {
  const sub = subtotal(session);
  const total = Math.max(0, sub - session.discountCents);
  return {
    items: session.items,
    subtotalCents: sub,
    discountCents: session.discountCents,
    totalCents: total,
    subtotalLabel: formatCents(sub),
    discountLabel: formatCents(session.discountCents),
    totalLabel: formatCents(total),
    coupon: session.coupon ?? null,
  };
}

function checkoutPayload(session: Session, modes: Set<FixtureFailureMode>) {
  session.taxCents = computeTax(session);
  const sub = subtotal(session);
  let total = Math.max(0, sub - session.discountCents + session.shippingCents + session.taxCents);
  if (modes.has("price_mismatch")) {
    total += 500;
  }
  return {
    ...cartPayload(session),
    shippingCents: session.shippingCents,
    taxCents: session.taxCents,
    shippingLabel: session.shippingCents ? formatCents(session.shippingCents) : "—",
    taxLabel: session.taxCents ? formatCents(session.taxCents) : "—",
    totalCents: total,
    totalLabel: formatCents(total),
  };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function send(res: ServerResponse, status: number, body: string, type: string, sid: string): void {
  res.writeHead(status, {
    "content-type": type,
    "set-cookie": `nl_sid=${sid}; Path=/; HttpOnly; SameSite=Lax`,
    "cache-control": "no-store",
  });
  res.end(body);
}

function json(res: ServerResponse, status: number, data: unknown, sid: string): void {
  send(res, status, JSON.stringify(data), "application/json; charset=utf-8", sid);
}

function failQuery(url: URL): string {
  return url.searchParams.get("fail") ?? "";
}

export async function handleFixture(
  req: IncomingMessage,
  res: ServerResponse,
  robotsBody = process.env.FIXTURE_ROBOTS ?? "User-agent: *\nAllow: /\n",
): Promise<void> {
  const sid = cookieId(req);
  const session = getSession(sid);
  const host = req.headers.host ?? "127.0.0.1";
  const url = new URL(req.url ?? "/", `http://${host}`);
  const modes = modesFromRequest(url);
  const method = req.method ?? "GET";
  const delayMs = Math.min(20_000, Math.max(0, Number(url.searchParams.get("delay") ?? "0") || 0));
  if (delayMs > 0 && method === "GET" && !url.pathname.startsWith("/api/") && url.pathname !== "/health" && url.pathname !== "/robots.txt") {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  if (url.pathname === "/health") {
    json(res, 200, { ok: true }, sid);
    return;
  }

  if (url.pathname === "/api/consent-clicks" && method === "GET") {
    json(res, 200, { clicks: consentClicks }, sid);
    return;
  }

  if (url.pathname === "/api/consent-reset" && method === "POST") {
    consentClicks.length = 0;
    json(res, 200, { ok: true }, sid);
    return;
  }

  if (url.pathname === "/api/consent-click" && method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { label?: string };
    consentClicks.push(String(body.label || "consent"));
    json(res, 200, { ok: true, count: consentClicks.length }, sid);
    return;
  }

  if (url.pathname === "/robots.txt") {
    send(res, 200, robotsBody, "text/plain; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/styles.css") {
    const css = await readFile(join(publicDir(), "styles.css"), "utf8");
    send(res, 200, css, "text/css; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/captcha") {
    send(res, 200, captchaPage(), "text/html; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/" && method === "GET") {
    const fail = failQuery(url);
    if (/\bcheckpoint_home\b/.test(fail)) {
      send(res, 429, securityCheckpointPage(), "text/html; charset=utf-8", sid);
      return;
    }
    if (url.searchParams.get("openCartDrawer") === "true" && /\bcart_drawer\b/.test(fail)) {
      send(
        res,
        200,
        homePage().replace(
          "</body>",
          `<div class="cart-drawer" data-cart-drawer style="position:fixed;right:0;top:0;width:320px;height:100%;background:#fff;z-index:40;padding:16px"><p>Your cart</p><p>Aurora Ceramic Mug</p><p>Qty: 1</p><button type="button">Remove</button><a href="/checkout?fail=${encodeURIComponent(fail)}" data-testid="checkout-button">Checkout</a></div></body>`,
        ),
        "text/html; charset=utf-8",
        sid,
      );
      return;
    }
    send(res, 200, homePage(fail), "text/html; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/products.json" && method === "GET") {
    const fail = failQuery(url);
    if (/\bslow_catalog\b/.test(fail)) {
      await new Promise((resolve) => setTimeout(resolve, 8000));
    }
    if (/\bcatalog_rank\b/.test(fail)) {
      json(
        res,
        200,
        {
          products: [
            { title: "Washable Rug", handle: "washable-rug", product_type: "Rug", variants: [{ id: 91, available: true, price: "56175", compare_at_price: "199.00", requires_shipping: true }] },
            { title: "Final Sale Towel", handle: "final-sale-towel", product_type: "Towel", tags: ["final sale"], variants: [{ id: 92, available: true, price: "40.00", requires_shipping: true }] },
            { title: "Bath Towel", handle: "bath-towel", product_type: "Towel", variants: [{ id: 93, available: true, price: "48.00", requires_shipping: true }] },
          ],
        },
        sid,
      );
      return;
    }
    if (/\bcatalog_retry\b/.test(fail)) {
      json(
        res,
        200,
        {
          products: [
            { title: "Discontinued Polo", handle: "gone-polo", product_type: "Shirt", variants: [{ id: 81, available: true, price: "36.00", requires_shipping: true }] },
            { title: "Aurora Ceramic Mug", handle: "aurora-mug", product_type: "Drinkware", variants: [{ id: 82, available: true, price: "28.00", requires_shipping: true }] },
            { title: "Bath Towel", handle: "bath-towel", product_type: "Towel", variants: [{ id: 83, available: true, price: "48.00", requires_shipping: true }] },
          ],
        },
        sid,
      );
      return;
    }
    if (/\bslow_catalog\b/.test(fail)) {
      json(
        res,
        200,
        { products: [{ title: "Aurora Ceramic Mug", handle: "aurora-mug", product_type: "Drinkware", variants: [{ id: 82, available: true, price: "28.00", requires_shipping: true }] }] },
        sid,
      );
      return;
    }
    send(res, 404, "Not found", "text/plain; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/slow-load.js" && method === "GET") {
    await new Promise((resolve) => setTimeout(resolve, 8000));
    send(res, 200, "window.__slowLoad = true;", "text/javascript; charset=utf-8", sid);
    return;
  }

  if ((url.pathname === "/products/gone-robe" || url.pathname === "/products/gone-polo") && method === "GET") {
    send(
      res,
      404,
      `<!doctype html><html><head><title>This Product is No Longer Available</title></head><body><h1>This Product is No Longer Available</h1><p>The product you requested could not be found.</p></body></html>`,
      "text/html; charset=utf-8",
      sid,
    );
    return;
  }

  if (url.pathname === "/products/aurora-mug" && method === "GET") {
    if (/\bcheckpoint_home\b/.test(failQuery(url))) {
      send(res, 429, securityCheckpointPage(), "text/html; charset=utf-8", sid);
      return;
    }
    send(res, 200, productPage(failQuery(url)), "text/html; charset=utf-8", sid);
    return;
  }

  if ((url.pathname === "/products/bath-towel" || url.pathname === "/products/washable-rug" || url.pathname === "/products/final-sale-towel") && method === "GET") {
    const title = url.pathname.endsWith("washable-rug") ? "Washable Rug" : url.pathname.endsWith("final-sale-towel") ? "Final Sale Towel" : "Bath Towel";
    const price = url.pathname.endsWith("washable-rug") ? "$561.75" : url.pathname.endsWith("final-sale-towel") ? "$40.00" : "$48.00";
    send(res, 200, productPage(failQuery(url)).replace("Aurora Ceramic Mug", title).replace("$28.00", price), "text/html; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/products/care-sample" && method === "GET") {
    send(res, 200, productPage(failQuery(url)).replace("Aurora Ceramic Mug", "Care sample accessory").replace("$28.00", "$8.00"), "text/html; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/cart" && method === "GET") {
    const fail = failQuery(url);
    if (/\bbot_verify\b/.test(fail)) {
      send(res, 429, botVerificationPage(), "text/html; charset=utf-8", sid);
      return;
    }
    if (/\bcart_drawer\b/.test(fail)) {
      res.writeHead(302, { location: `/?openCartDrawer=true&fail=${encodeURIComponent(fail)}`, "set-cookie": `cp_sid=${sid}; Path=/` });
      res.end();
      return;
    }
    send(res, 200, cartPage(fail), "text/html; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/cart.js" && method === "GET") {
    if (/\bno_cart_js\b|\bruggable_drawer\b|\bfake_shopify\b/.test(failQuery(url))) {
      json(res, 404, { error: "not found" }, sid);
      return;
    }
    const hideCount = /\bcart_dawn\b|\bcart_custom\b|\bcart_qty_late\b|\bcart_drawer\b|\bempty_cart_badge\b/.test(failQuery(url));
    json(
      res,
      200,
      {
        item_count: hideCount ? 0 : session.items.reduce((sum, item) => sum + item.qty, 0),
        items: hideCount ? [] : session.items,
      },
      sid,
    );
    return;
  }

  if (url.pathname === "/cart-hold.js" && method === "GET") {
    await new Promise((resolve) => setTimeout(resolve, 9000));
    send(res, 200, "window.__cartHold = true;", "text/javascript; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/checkout" && method === "GET") {
    send(
      res,
      200,
      checkoutPage(failQuery(url), modes.has("js_error_checkout"), modes.has("mobile_overlay")),
      "text/html; charset=utf-8",
      sid,
    );
    return;
  }

  if (url.pathname === "/confirmation" && method === "GET") {
    send(res, 200, confirmationPage(url.searchParams.get("order") ?? "NL-TEST"), "text/html; charset=utf-8", sid);
    return;
  }

  if (url.pathname === "/api/sessions" && method === "GET") {
    json(
      res,
      200,
      {
        sessions: [...sessions.entries()].map(([id, item]) => ({ id, itemCount: item.items.length })),
      },
      sid,
    );
    return;
  }

  if (url.pathname === "/api/cart" && method === "GET") {
    json(res, 200, cartPayload(session), sid);
    return;
  }

  if (url.pathname === "/api/cart" && method === "POST") {
    if (modes.has("broken_add_to_cart")) {
      json(res, 500, { ok: false, error: "Cart service unavailable" }, sid);
      return;
    }
    if (/\bempty_cart_badge\b/.test(failQuery(url))) {
      json(res, 200, { ok: true, cart: cartPayload(session) }, sid);
      return;
    }
    const body = JSON.parse((await readBody(req)) || "{}") as { variant?: string; qty?: number };
    const variant = body.variant === "ink" ? "Ink" : "Sand";
    session.items = [
      {
        sku: PRODUCT.sku,
        title: PRODUCT.title,
        variant,
        qty: Math.max(1, Number(body.qty) || 1),
        priceCents: PRODUCT.priceCents,
      },
    ];
    json(res, 200, { ok: true, cart: cartPayload(session) }, sid);
    return;
  }

  if (url.pathname === "/api/coupon" && method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { code?: string };
    const code = (body.code ?? "").trim().toUpperCase();
    if (code !== "PULSE10") {
      json(res, 200, { ok: false, message: "That code is not valid." }, sid);
      return;
    }
    if (modes.has("coupon_silent_fail")) {
      json(res, 200, { ok: true, message: "Coupon applied." }, sid);
      return;
    }
    session.coupon = code;
    session.discountCents = Math.round(subtotal(session) * 0.1);
    json(res, 200, { ok: true, message: "Coupon applied.", cart: cartPayload(session) }, sid);
    return;
  }

  if (url.pathname === "/api/shipping" && method === "GET") {
    if (modes.has("shipping_api_500")) {
      json(res, 500, { ok: false, error: "Shipping provider timeout" }, sid);
      return;
    }
    json(
      res,
      200,
      {
        ok: true,
        rates: [
          { id: "standard", label: "Standard · $5.00", cents: 500 },
          { id: "express", label: "Express · $12.00", cents: 1200 },
        ],
      },
      sid,
    );
    return;
  }

  if (url.pathname === "/api/shipping/select" && method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { id?: string };
    session.shippingId = body.id === "express" ? "express" : "standard";
    session.shippingCents = session.shippingId === "express" ? 1200 : 500;
    session.taxCents = computeTax(session);
    json(res, 200, checkoutPayload(session, modes), sid);
    return;
  }

  if (url.pathname === "/api/checkout" && method === "GET") {
    json(res, 200, checkoutPayload(session, modes), sid);
    return;
  }

  if (url.pathname === "/api/pay" && method === "POST") {
    if (modes.has("slow_payment")) {
      await new Promise((resolve) => setTimeout(resolve, 12_000));
    }
    const body = JSON.parse((await readBody(req)) || "{}") as { card?: string; email?: string };
    if (!isKnownTestPan(body.card ?? "")) {
      json(res, 400, { ok: false, error: "Only the documented test card is accepted." }, sid);
      return;
    }
    if (!session.items.length) {
      json(res, 400, { ok: false, error: "Cart is empty." }, sid);
      return;
    }
    const orderId = `NL-${Date.now().toString().slice(-8)}`;
    sessions.set(sid, { items: [], discountCents: 0, shippingCents: 0, taxCents: 0 });
    json(res, 200, { ok: true, orderId }, sid);
    return;
  }

  send(res, 404, "Not found", "text/plain; charset=utf-8", sid);
}

export function startFixtureServer(
  port = Number(process.env.FIXTURE_PORT ?? 4173),
  robotsBody = process.env.FIXTURE_ROBOTS ?? "User-agent: *\nAllow: /\n",
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    handleFixture(req, res, robotsBody).catch((err) => {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(err instanceof Error ? err.message : "Fixture error");
    });
  });
  return new Promise((resolve, reject) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({
        port,
        close: () =>
          new Promise((resClose, rejClose) => {
            server.close((err) => (err ? rejClose(err) : resClose()));
          }),
      });
    });
    server.on("error", reject);
  });
}

const entry = process.argv[1] ?? "";
if (entry.endsWith("fixture/server.js") || entry.endsWith("fixture/server.ts")) {
  const port = Number(process.env.FIXTURE_PORT ?? 4173);
  startFixtureServer(port).then(() => {
    process.stdout.write(`Northline Goods fixture store at http://127.0.0.1:${port}\n`);
  });
}
