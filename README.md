# CheckoutPulse

Find out your checkout is broken before your customers do.

CheckoutPulse is an open-source checkout stress-tester. A headless Chromium browser shops a store like a customer, checks every checkout step, and writes a report that shows exactly where checkout broke, with screenshots, timings, console errors, and failed requests.

This repository is stage 1: on-demand audits. Stage 2 will add scheduled monitoring and alerts.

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

A tiny local UI is available with `checkoutpulse ui`. It starts audits and lists reports. The Playwright runner cannot run on Vercel serverless; use the CLI or Docker.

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

## Static site

The landing page and sample report viewer are static files. They deploy to Vercel with `vercel.json`.

```bash
npm run build
npx serve site-dist
```

## Architecture

1. Safety gates validate the URL, authorization, robots.txt, rate limits, test cards, and CAPTCHA.
2. An adapter resolves the storefront and performs each checkout action.
3. The flow engine owns readiness, timeouts, retries with backoff, evidence, and step attribution.
4. Checks turn evidence into findings.
5. The reporter writes HTML and JSON.

## Safety policy

- Only test stores you own or are authorized to test.
- Non-localhost targets require `--authorized` or `authorized: true`.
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

## Limitations

- Live Shopify and WooCommerce stores were not part of the automated verification in this environment.
- The generic adapter can miss custom checkouts.
- Shipping and tax checks need visible amounts.
- Docker was not run here if no daemon was available.
- The Vercel site is static only.

## Roadmap

**Stage 2:** scheduled monitoring, stored history, and alerts when a previously healthy checkout step starts failing.

## License

MIT. Copyright CheckoutPulse contributors.
