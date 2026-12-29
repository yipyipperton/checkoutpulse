import { describe, expect, it } from "vitest";
import { parseRobots, pathAllowed } from "../../src/safety/robots.js";

describe("robots.txt", () => {
  it("honors disallow rules for the matching user agent", () => {
    const { rules } = parseRobots("User-agent: *\nDisallow: /checkout\nAllow: /\n");
    expect(pathAllowed("/products/mug", rules)).toBe(true);
    expect(pathAllowed("/checkout", rules)).toBe(false);
  });

  it("lets a longer allow win over a shorter disallow", () => {
    const { rules } = parseRobots("User-agent: *\nDisallow: /cart\nAllow: /cart/public\n");
    expect(pathAllowed("/cart/public", rules)).toBe(true);
  });
});
