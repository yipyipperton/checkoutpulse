# Safety policy

CheckoutPulse is an audit tool for stores you own or are authorized to test.

1. Pass `--authorized` for every non-localhost target.
2. Private-network addresses are blocked, except the local fixture on loopback.
3. robots.txt is fetched and honored by default for non-fixture targets.
4. The runner waits between actions to avoid hammering a storefront.
5. Payment uses well-known test cards only. Real PANs are refused.
6. If a CAPTCHA or bot challenge appears, the audit stops and reports a blocker.
7. URLs must be http or https, without embedded credentials.
