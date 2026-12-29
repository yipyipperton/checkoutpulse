export const HELP = `CheckoutPulse — find out your checkout is broken before your customers do.

Usage:
  checkoutpulse audit --url <url> [options]
  checkoutpulse fixture [--port 4173]
  checkoutpulse ui [--port 4174]
  checkoutpulse help

Audit options:
  --url <url>            Store or product URL (required)
  --adapter <id>         auto | fixture | shopify | woocommerce | generic
  --authorized           Required for any non-localhost target
  --ignore-robots        Skip robots.txt checks (still requires --authorized)
  --coupon <code>        Optional coupon to apply
  --out <dir>            Output directory (default ./reports/latest)
  --viewport <name>      desktop | mobile | both (default both)
  --headed               Show the browser
  --product-path <path>  Product path if --url is a store origin
  --no-trace             Disable Playwright traces
  --no-video             Disable video capture

Safety:
  Only test stores you own or are authorized to test.
  Non-localhost targets require --authorized.
  Private-network targets are blocked except the local fixture.
  Only well-known test cards are submitted.
  CAPTCHA or bot protection stops the run.

The hosted site runs a public quick scan that stops at checkout.
The full authorized checkout audit, including test payment, runs in this CLI or the Docker image.
`;
