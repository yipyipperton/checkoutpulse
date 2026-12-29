# Contributing to CheckoutPulse

Thanks for helping improve checkout audits.

## Ground rules

- Only add tests that run against the local fixture store or mocked pages.
- Do not add CAPTCHA bypasses, stealth plugins, or real payment credentials.
- Keep diagnostics uncertain: describe probable causes, not confirmed root causes.
- Do not commit personal names, personal emails, or secrets.

## Development

```bash
npm install
npx playwright install chromium
npm run typecheck
npm test
npm run build
```

Start the fixture store with `node dist/cli/index.js fixture` after a build, or `npx tsx src/fixture/server.ts` during development.

## Pull requests

1. Describe the checkout failure you are trying to catch.
2. Add or update a fixture failure mode when the change is about detection.
3. Keep the adapter interface documented if you add a platform.

## Reporting issues

Include the adapter, viewport, step id, and a redacted report. Do not paste real customer data or live card details.
