import { describe, it, expect } from "vitest";
import { keyFromRecord, keyFromPairs } from "./dimension-key.js";

describe("dimension-key", () => {
  it("produces the same key from a record and from k/v pairs", () => {
    const record = { location: "eastus", SddcID: "s1", role: "internal" };
    const pairs = [
      { k: "role", v: "internal" },
      { k: "location", v: "eastus" },
      { k: "SddcID", v: "s1" },
    ];
    expect(keyFromRecord(record)).toBe(keyFromPairs(pairs));
  });

  it("sorts keys so ordering does not matter", () => {
    expect(keyFromRecord({ b: "2", a: "1" })).toBe("a=1;b=2");
  });
});
