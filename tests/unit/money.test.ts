import { describe, expect, it } from "vitest";
import { formatCents, parseMoneyToCents } from "../../src/money.js";
import { isKnownTestPan, looksLikeRealPan } from "../../src/safety/payment.js";
import { couponFinding, priceMismatchFinding, shippingTaxFindings } from "../../src/checks/index.js";

describe("money and checks", () => {
  it("parses currency labels", () => {
    expect(parseMoneyToCents("$28.00")).toBe(2800);
    expect(parseMoneyToCents("Total $1,234.50")).toBe(123450);
    expect(formatCents(2800)).toBe("$28.00");
  });

  it("accepts only known test cards", () => {
    expect(isKnownTestPan("4242424242424242")).toBe(true);
    expect(looksLikeRealPan("4111111111111111")).toBe(true);
  });

  it("flags missing shipping and tax", () => {
    const findings = shippingTaxFindings({ shippingText: "—", taxText: "—" }, "desktop");
    expect(findings.map((f) => f.check)).toEqual(["missing_shipping", "missing_tax"]);
  });

  it("flags coupon and price mismatches", () => {
    expect(couponFinding(false, "mobile", ["no discount"])?.check).toBe("coupon_not_applied");
    const mismatch = priceMismatchFinding(2520, { shippingCents: 500, taxCents: 242, totalCents: 3762 }, "desktop");
    expect(mismatch?.check).toBe("price_mismatch");
  });
});
