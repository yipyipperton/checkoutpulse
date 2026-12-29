import { describe, expect, it } from "vitest";
import { assertAuthorizedTarget, parseTargetUrl } from "../../src/safety/url.js";

describe("URL safety", () => {
  it("accepts the local fixture", () => {
    const check = parseTargetUrl("http://127.0.0.1:4173/products/aurora-mug");
    expect(check.ok).toBe(true);
    expect(check.isLocalFixture).toBe(true);
  });

  it("blocks private network targets", () => {
    const check = parseTargetUrl("http://192.168.1.20/shop");
    expect(check.ok).toBe(false);
  });

  it("requires authorization for public hosts", () => {
    expect(() => assertAuthorizedTarget("https://example.com/products/mug", false)).toThrow(/authorized/i);
    expect(assertAuthorizedTarget("https://example.com/products/mug", true).hostname).toBe("example.com");
  });

  it("rejects non-http schemes and credentialed URLs", () => {
    expect(parseTargetUrl("file:///etc/passwd").ok).toBe(false);
    expect(parseTargetUrl("https://user:pass@example.com").ok).toBe(false);
  });
});
