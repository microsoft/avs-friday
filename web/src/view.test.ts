import { describe, it, expect } from "vitest";
import { buildGroups, resolveHierarchy } from "./view.js";
import type { ResourceResult, SimulationEnvelope } from "./types.js";

function res(over: Partial<ResourceResult> & { key: string }): ResourceResult {
  return { dimensions: { location: "eastus" }, status: "healthy", severity: null, firingCount: 0, message: null, ...over };
}

function env(resources: ResourceResult[], groupHierarchy?: string[]): SimulationEnvelope {
  return {
    schemaVersion: "1",
    executionStatus: "complete",
    verdict: "would_not_fire",
    provenance: {
      monitorId: "m", monitorName: "M", monitorVersion: null, contentHash: "h",
      tenant: "T", windowStartUtc: "a", windowEndUtc: "b", source: "geneva-preview",
      homeStamp: "s", generatedAtUtc: "g",
    },
    summary: { totalResources: resources.length, firingResources: 0, healthyResources: 0, noDataResources: 0, erroredResources: 0 },
    resources,
    decisionTraces: [],
    diagnostics: [],
    ...(groupHierarchy ? { groupHierarchy } : {}),
  };
}

const sample = [
  res({ key: "a", dimensions: { location: "eastus", SddcID: "a" }, status: "healthy" }),
  res({ key: "b", dimensions: { location: "eastus", SddcID: "b" }, status: "firing", severity: 3, firingCount: 1 }),
  res({ key: "c", dimensions: { location: "westus", SddcID: "c" }, status: "healthy" }),
];

describe("resolveHierarchy", () => {
  it("uses the envelope topology hierarchy by default", () => {
    expect(resolveHierarchy(env(sample, ["location", "SddcID"]), null)).toEqual(["location", "SddcID"]);
  });
  it("falls back to location when no hierarchy is present", () => {
    expect(resolveHierarchy(env(sample), null)).toEqual(["location"]);
  });
  it("honors a comma-list and disables on none", () => {
    expect(resolveHierarchy(env(sample), "SddcID,location")).toEqual(["SddcID", "location"]);
    expect(resolveHierarchy(env(sample), "none")).toEqual([]);
  });
});

describe("buildGroups", () => {
  it("groups single-level by dimension, firing first, rolled-up counts", () => {
    const groups = buildGroups(sample, ["location"]);
    expect(groups[0]!.value).toBe("eastus");
    expect(groups[0]!.status).toBe("fire");
    expect(groups[0]!.counts.total).toBe(2);
    expect(groups[0]!.counts.firing).toBe(1);
    expect(groups[0]!.children).toHaveLength(0);
  });

  it("nests by location then SddcID with leaves on the deepest level", () => {
    const groups = buildGroups(sample, ["location", "SddcID"]);
    const east = groups.find((g) => g.value === "eastus")!;
    expect(east.status).toBe("fire");
    expect(east.resources).toHaveLength(0);
    expect(east.children).toHaveLength(2);
    expect(east.children[0]!.status).toBe("fire");
  });

  it("returns no groups when the hierarchy is empty", () => {
    expect(buildGroups(sample, [])).toHaveLength(0);
  });

  it("stays healthy when evaluated resources are healthy despite unknowns", () => {
    const resources = [
      res({ key: "a", dimensions: { location: "eastus" }, status: "healthy" }),
      res({ key: "b", dimensions: { location: "eastus" }, status: "error", message: "x" }),
    ];
    expect(buildGroups(resources, ["location"])[0]!.status).toBe("ok");
  });

  it("is unknown only when nothing in the group evaluated", () => {
    const resources = [
      res({ key: "a", dimensions: { location: "eastus" }, status: "error", message: "x" }),
      res({ key: "b", dimensions: { location: "eastus" }, status: "no_data" }),
    ];
    expect(buildGroups(resources, ["location"])[0]!.status).toBe("unknown");
  });
});
