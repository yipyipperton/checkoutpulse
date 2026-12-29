import { describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { parseFailureModes } from "../../src/fixture/modes.js";

describe("cli and fixture modes", () => {
  it("parses flags", () => {
    const parsed = parseArgs(["audit", "--url", "http://127.0.0.1:4173", "--authorized", "--adapter", "fixture"]);
    expect(parsed.command).toBe("audit");
    expect(parsed.flags.url).toBe("http://127.0.0.1:4173");
    expect(parsed.flags.authorized).toBe(true);
    expect(parsed.flags.adapter).toBe("fixture");
  });

  it("parses fixture failure modes", () => {
    expect([...parseFailureModes("broken_add_to_cart,slow_payment")]).toEqual(["broken_add_to_cart", "slow_payment"]);
  });
});
