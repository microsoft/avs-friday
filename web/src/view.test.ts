import { describe, it, expect } from "vitest";
import { buildGroups, groupDimensionFor } from "./view.js";
import type { ResourceResult } from "./types.js";

function res(over: Partial<ResourceResult> & { key: string }): ResourceResult {
  return { dimensions: { location: "eastus" }, status: "healthy", severity: null, firingCount: 0, message: null, ...over };
}

describe("groupDimensionFor", () => {
  it("defaults to location when present", () => {
    expect(groupDimensionFor([res({ key: "a" })], null)).toBe("location");
  });
  it("returns null for none", () => {
    expect(groupDimensionFor([res({ key: "a" })], "none")).toBeNull();
  });
});

describe("buildGroups", () => {
  it("groups by dimension, firing first, rolled-up counts", () => {
    const resources = [
      res({ key: "a", dimensions: { location: "eastus" }, status: "healthy" }),
      res({ key: "b", dimensions: { location: "eastus" }, status: "firing", severity: 3, firingCount: 1 }),
      res({ key: "c", dimensions: { location: "westus" }, status: "healthy" }),
    ];
    const groups = buildGroups(resources, "location");
    expect(groups[0]!.value).toBe("eastus");
    expect(groups[0]!.status).toBe("fire");
    expect(groups[0]!.counts.total).toBe(2);
    expect(groups[0]!.counts.firing).toBe(1);
  });

  it("returns no groups when disabled", () => {
    expect(buildGroups([res({ key: "a" })], null)).toHaveLength(0);
  });

  it("stays healthy when evaluated resources are healthy despite unknowns", () => {
    const resources = [
      res({ key: "a", dimensions: { location: "eastus" }, status: "healthy" }),
      res({ key: "b", dimensions: { location: "eastus" }, status: "error", message: "x" }),
    ];
    const groups = buildGroups(resources, "location");
    expect(groups[0]!.status).toBe("ok");
  });

  it("is unknown only when nothing in the group evaluated", () => {
    const resources = [
      res({ key: "a", dimensions: { location: "eastus" }, status: "error", message: "x" }),
      res({ key: "b", dimensions: { location: "eastus" }, status: "no_data" }),
    ];
    const groups = buildGroups(resources, "location");
    expect(groups[0]!.status).toBe("unknown");
  });

});
