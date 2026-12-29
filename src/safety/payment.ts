const TEST_PANS = new Set([
  "4242424242424242",
  "4000000000000002",
  "4000000000009995",
  "5555555555554444",
  "2223003122003222",
  "378282246310005",
  "6011111111111117",
]);

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

export function isKnownTestPan(pan: string): boolean {
  return TEST_PANS.has(digitsOnly(pan));
}

export function assertTestCard(pan: string): void {
  const digits = digitsOnly(pan);
  if (!isKnownTestPan(digits)) {
    throw new Error(
      "CheckoutPulse only submits well-known test card numbers. Real card details are refused.",
    );
  }
}

export function looksLikeRealPan(pan: string): boolean {
  const digits = digitsOnly(pan);
  if (digits.length < 13 || digits.length > 19) return false;
  return !isKnownTestPan(digits);
}
