import { describe, it, expect } from "vitest";
import { unixMsToIso, isoToUnixMs, parseTimeRange, KNOWN_RANGES } from "./time.js";

describe("time", () => {
  it("round-trips epoch ms through ISO", () => {
    const ms = Date.UTC(2026, 6, 17, 12, 0, 0);
    expect(isoToUnixMs(unixMsToIso(ms))).toBe(ms);
  });

  it("unixMsToIso rejects non-finite input", () => {
    expect(() => unixMsToIso(Number.NaN)).toThrow(RangeError);
    expect(() => unixMsToIso(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it("isoToUnixMs rejects an invalid datetime", () => {
    expect(() => isoToUnixMs("not-a-date")).toThrow(RangeError);
  });

  it("parseTimeRange resolves known ranges to durations", () => {
    expect(parseTimeRange("1h")).toBe(3_600_000);
    expect(parseTimeRange("24h")).toBe(86_400_000);
  });

  it("parseTimeRange returns null for an unknown range", () => {
    expect(parseTimeRange("7d")).toBeNull();
  });

  it("exposes the known range names", () => {
    expect(KNOWN_RANGES).toContain("6h");
    expect(KNOWN_RANGES).toContain("12h");
  });
});
