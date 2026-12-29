import { describe, expect, it } from "vitest";
import { assertPublicScanUrl, isBlockedAddress } from "../../src/safety/ssrf.js";

describe("public scan SSRF checks", () => {
  it("blocks loopback, private, link-local, and metadata addresses", async () => {
    await expect(assertPublicScanUrl("http://127.0.0.1:4173/")).rejects.toThrow(/loopback|local/i);
    await expect(assertPublicScanUrl("http://localhost/shop")).rejects.toThrow(/loopback|local/i);
    await expect(assertPublicScanUrl("http://192.168.1.20/shop")).rejects.toThrow(/private|blocked/i);
    await expect(assertPublicScanUrl("http://10.0.0.8/")).rejects.toThrow(/private|blocked/i);
    await expect(assertPublicScanUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(/private|blocked|metadata/i);
    await expect(assertPublicScanUrl("http://[::1]/")).rejects.toThrow(/loopback|local|private/i);
  });

  it("allows loopback only when the local fixture flag is set", async () => {
    const url = await assertPublicScanUrl("http://127.0.0.1:4173/products/aurora-mug", { allowLoopback: true });
    expect(url.hostname).toBe("127.0.0.1");
  });

  it("rejects non-http schemes and credentialed URLs", async () => {
    await expect(assertPublicScanUrl("file:///etc/passwd")).rejects.toThrow(/http/i);
    await expect(assertPublicScanUrl("https://user:pass@example.com")).rejects.toThrow(/credential/i);
  });

  it("classifies reserved addresses", () => {
    expect(isBlockedAddress("127.0.0.1")).toBe(true);
    expect(isBlockedAddress("169.254.169.254")).toBe(true);
    expect(isBlockedAddress("100.64.0.1")).toBe(true);
    expect(isBlockedAddress("8.8.8.8")).toBe(false);
  });
});
