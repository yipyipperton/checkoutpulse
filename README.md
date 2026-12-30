# CheckoutPulse

Find out your checkout is broken before your customers do.

CheckoutPulse is an open-source checkout stress-tester. A headless Chromium browser shops a store like a customer, checks every checkout step, and writes a report that shows exactly where checkout broke, with screenshots, timings, console errors, and failed requests.

The hosted site at [https://checkoutpulse.vercel.app](https://checkoutpulse.vercel.app) runs a public quick scan. Anyone can paste a store URL and get a report up to the checkout page. The full authorized checkout audit, including test payment, stays in the CLI and Docker runner.

This repository is stage 1: on-demand audits and the hosted quick scan. Stage 2 will add scheduled monitoring, alerts, and an authorized full checkout audit on the website.

## Quick start

Requirements: Node.js 22+ and Playwright Chromium.

```bash
npm install
npx playwright install chromium
npm run build
node dist/cli/index.js fixture
```

In another terminal:

```bash
node dist/cli/index.js audit \
  --url http://127.0.0.1:4173/products/aurora-mug \
  --adapter fixture \
  --coupon PULSE10 \
  --out ./reports/healthy
```

Open `reports/healthy/report.html`.

The demo never needs a real store. The fixture shop, Northline Goods, can turn failure modes on with a query string:

```bash
node dist/cli/index.js audit \
  --url "http://127.0.0.1:4173/products/aurora-mug?fail=price_mismatch" \
  --adapter fixture \
  --coupon PULSE10
```

Failure modes: `broken_add_to_cart`, `js_error_checkout`, `shipping_api_500`, `coupon_silent_fail`, `mobile_overlay`, `slow_payment`, `price_mismatch`. Combine them with commas.

## CLI

```bash
checkoutpulse audit --url <url> [options]
checkoutpulse fixture [--port 4173]
checkoutpulse ui [--port 4174]
```

| Option | Meaning |
| --- | --- |
| `--url` | Store or product URL |
| `--adapter` | `auto`, `fixture`, `shopify`, `woocommerce`, `generic` |
| `--authorized` | Required for any non-localhost target |
| `--ignore-robots` | Skip robots.txt (still requires authorization) |
| `--coupon` | Optional coupon code |
| `--viewport` | `desktop`, `mobile`, or `both` |
| `--out` | Report directory |
| `--headed` | Show the browser |

A tiny local UI is available with `checkoutpulse ui`. It starts authorized audits and lists reports.

## Hosted quick scan

Open the live site, paste a store or product URL, and press Scan. The serverless function launches headless Chromium, then:

1. Detects Shopify, WooCommerce, or a generic storefront.
2. Finds a product and selects a variant when a control is present.
3. Adds the item to the cart and opens the cart.
4. Navigates to the checkout page and **stops**.

The public scan does **not** type personal data, submit checkout forms, apply payment, or place orders. It records per-step pass or fail, timings, JavaScript console errors, failed and 4xx/5xx requests, dead buttons, broken images and links on visited pages, slow pages, mixed content, and whether checkout is reachable. Screenshots are compressed JPEGs in the JSON report. Resources the scanner itself blocks, such as fonts, media, and third-party tracking images, are left out of the issue list. Repeated findings are grouped by check, with per-step counts and up to three sample messages. Account and login links are skipped in the broken-link check.

A full checkout audit with contact, shipping, coupon, and test payment requires store-owner authorization. That remains a CLI and Docker feature. The website explains this and does not fake a completed payment.

### What the public endpoint will not do

- Visit private, loopback, link-local, or metadata addresses.
- Follow `file:` or other non-http schemes.
- Ignore robots.txt disallows for the paths it visits. If `/cart` or `/checkout` is disallowed, the scan still checks the homepage, product, variant, and add-to-cart steps, then stops with an informational robots outcome.
- Bypass a CAPTCHA or bot challenge. Those scans stop with “blocked by bot protection.”
- Keep scanning forever. It caps pages visited and total time, and returns a partial report if the budget runs out.
- Run two scans at once. Fluid compute stays on, and concurrent scans can run on separate instances. If two requests still share one instance, the second waits up to 30 seconds. The page shows a queued state and keeps retrying.

Rate limits are best-effort and in-memory: 6 scans per IP per 10 minutes, and a 45 second cooldown per store hostname. A recycled function instance forgets those counters.

The scanner identifies itself as `CheckoutPulse/0.2 (+https://github.com/yipyipperton/checkoutpulse; public quick scan)`.

## Docker

```bash
docker build -t checkoutpulse .
docker run --rm -v "$PWD/reports:/reports" checkoutpulse audit \
  --url http://host.docker.internal:4173/products/aurora-mug \
  --adapter fixture
```

The image is based on `mcr.microsoft.com/playwright:v1.66.1-noble`.

## Adapters

See [docs/adapters.md](docs/adapters.md).

- **fixture** — Northline Goods, used by tests and the README demo.
- **shopify** — Online Store patterns and the Bogus test gateway.
- **woocommerce** — classic checkout with Stripe test mode or Cash on delivery.
- **generic** — heuristics for add-to-cart and checkout controls on arbitrary sites.

Shopify and WooCommerce adapters are implemented from public storefront patterns. They were not run against live merchant stores in this repository's verification.

## Checks

- JavaScript errors
- HTTP 4xx/5xx and failed requests
- Slow steps against configurable budgets
- Dead buttons (click with no navigation or DOM change)
- Missing or zero shipping and tax
- Coupon not applied
- Price mismatch between cart and checkout
- Full flow at desktop 1280×800 and mobile 390×844

Each failure is attributed to a step. Diagnostics include a probable cause and suggested next steps, phrased as hypotheses.

## Reports

Each audit writes:

- `report.html` — self-contained timeline with embedded screenshots
- `report.json` — machine-readable result
- `screenshots/`
- `traces/` and `video/` when enabled

Sample reports in `samples/` were generated from real fixture runs.

## Static site and Vercel

The landing page, sample report viewer, and scan form are static files. The scan itself is the Vercel function at `api/scan.ts`.

```bash
npm run build
npx serve site-dist
```

Local scan against the fixture store:

```bash
npx tsx src/fixture/server.ts
npm run build:site
npm run scan:local
```

Then open `http://127.0.0.1:4175`. Loopback scanning is allowed only on this local server, never on Vercel.

### Vercel deployment notes

- `vercel.json` and `api/scan.ts` set `maxDuration` to 150 seconds. Hobby Fluid compute currently allows up to 300 seconds. The scanner runs desktop first, then mobile. It stops itself at 110 seconds, caps desktop at about 55 percent of that budget so mobile still gets a share, and reuses the product URL found on desktop. Mobile screenshots load first-party images. Fonts, media, and third-party tracking images stay blocked. `fluid` is left on so the function can use the 150 second duration.
- The function uses `playwright-core` and `@sparticuz/chromium`. The compressed Chromium binary is about 70 MB unpacked and is meant to fit the standard 250 MB uncompressed function limit. `@sparticuz/chromium-min` is the fallback if a deploy exceeds that limit; it needs a hosted Chromium pack.
- `includeFiles` keeps `node_modules/@sparticuz/chromium/**` in the function bundle.
- Chromium needs more memory than a typical function. Set function memory to 1600 MB or more in the Vercel dashboard. Fluid compute does not take memory from `vercel.json`.
- CI and local tests launch regular Playwright Chromium, not the Sparticuz binary.
- Playwright 1.66.1 expects Chromium 161. `@sparticuz/chromium` 158.0.1 ships Chromium 158. That version gap must be checked on a real Vercel deploy. If launch fails, the next step is to align the two packages or switch to `@sparticuz/chromium-min` with a matching pack.
- The response body limit on Vercel is 4.5 MB. Oversized reports drop screenshots and still return the rest of the findings.

## Architecture

1. Safety gates validate the URL, authorization, robots.txt, rate limits, test cards, and CAPTCHA.
2. An adapter resolves the storefront and performs each checkout action.
3. The flow engine owns readiness, timeouts, retries with backoff, evidence, and step attribution.
4. Checks turn evidence into findings.
5. The reporter writes HTML and JSON.

## Safety policy

- Only test stores you own or are authorized to test with the full CLI audit.
- Non-localhost CLI targets require `--authorized` or `authorized: true`.
- The public scan is limited to reaching checkout and never submits an order.
- Private-network targets are blocked except the local fixture on loopback.
- robots.txt is respected by default for non-fixture targets.
- Requests are rate-limited.
- Only well-known test card numbers are submitted. Real cards are refused. The fixture store never places a real order.
- CAPTCHA and bot-protection challenges stop the audit. There is no bypass.

## Testing

```bash
npm run typecheck
npm test
npm run build
```

Unit tests use Vitest. End-to-end tests use Playwright Test against the local fixture. Nothing in the default test suite hits a real merchant website.

To check a deployed scan endpoint:

```bash
npm run smoke:live -- https://www.allbirds.com
```

That posts the store URL to `https://checkoutpulse.vercel.app/api/scan` and prints a compact step summary. Set `CHECKOUTPULSE_SCAN_URL` to point at another deployment.

## Limitations

- Live Shopify and WooCommerce stores were not part of the automated verification in this environment.
- The generic adapter can miss custom checkouts.
- Shipping and tax checks need visible amounts.
- Docker was not run here if no daemon was available.
- The public scan stops at checkout and cannot prove that payment, tax, or shipping calculation works.
- Generic storefronts can hide add-to-cart or checkout controls behind custom markup.
- Shopify demo stores often disallow `/cart` and `/checkout` in robots.txt. The scan honors that, reports an informational stop, and still reports the earlier product and add-to-cart checks.
- A missing control or step timeout is reported as inconclusive, not as a confirmed store failure.
- In-memory rate limits are best-effort on serverless instances.
- Real Vercel Chromium launch, function size, and memory still need a deploy check.

## Roadmap

**Stage 2:** store-owner authorization for a full checkout audit on the website, plus scheduled monitoring, stored history, and alerts when a previously healthy checkout step starts failing.

## License

MIT. Copyright CheckoutPulse contributors.
