import { describe, it, expect } from "vitest";
import { toReportModel, buildGroups, resolveHierarchy } from "./report-model.js";
import type { SimulationEnvelopeV1, ResourceResult } from "./envelope.js";

function res(over: Partial<ResourceResult> & { key: string }): ResourceResult {
  return {
    dimensions: {},
    status: "healthy",
    severity: null,
    firingCount: 0,
    message: null,
    ...over,
  };
}

const resources: ResourceResult[] = [
  res({ key: "a", dimensions: { location: "eastus", SddcID: "a" }, status: "healthy" }),
  res({ key: "b", dimensions: { location: "eastus", SddcID: "b" }, status: "firing", severity: 3, firingCount: 1 }),
  res({ key: "c", dimensions: { location: "westus", SddcID: "c" }, status: "healthy" }),
  res({ key: "d", dimensions: { location: "westus", SddcID: "d" }, status: "error", message: "x" }),
];

function envelope(over: Partial<SimulationEnvelopeV1> = {}): SimulationEnvelopeV1 {
  return {
    schemaVersion: "1",
    executionStatus: "partial",
    verdict: "would_fire",
    provenance: {
      monitorId: "m", monitorName: "M", monitorVersion: null, contentHash: "h",
      tenant: "T", windowStartUtc: "a", windowEndUtc: "b", source: "geneva-preview",
      homeStamp: "s", generatedAtUtc: "g",
    },
    summary: { totalResources: 4, firingResources: 1, healthyResources: 2, noDataResources: 0, erroredResources: 1 },
    resources,
    decisionTraces: [{ evidenceId: "e", resourceKey: "b", conditionName: "sev3", firedAtUtc: "t", severity: 3, summary: "s", metrics: {} }],
    diagnostics: [],
    ...over,
  };
}

describe("resolveHierarchy", () => {
  it("uses the envelope's topology hierarchy by default", () => {
    expect(resolveHierarchy(envelope({ groupHierarchy: ["location", "SddcID"] }), null)).toEqual([
      "location",
      "SddcID",
    ]);
  });

  it("falls back to location when no topology hierarchy is present", () => {
    expect(resolveHierarchy(envelope(), null)).toEqual(["location"]);
  });

  it("honors an explicit comma-list and disables on none", () => {
    expect(resolveHierarchy(envelope(), "SddcID,location")).toEqual(["SddcID", "location"]);
    expect(resolveHierarchy(envelope(), "none")).toEqual([]);
  });

  it("drops requested dimensions the data does not have", () => {
    expect(resolveHierarchy(envelope(), "location,role")).toEqual(["location"]);
  });

  it("falls back to the first dimension when location is absent", () => {
    const noLoc = envelope({ resources: [res({ key: "z", dimensions: { role: "internal" } })] });
    expect(resolveHierarchy(noLoc, null)).toEqual(["role"]);
  });
});

describe("buildGroups (single level)", () => {
  it("groups by the dimension and rolls up counts", () => {
    const groups = buildGroups(resources, ["location"]);
    expect(groups).toHaveLength(2);
    const east = groups.find((g) => g.value === "eastus")!;
    expect(east.counts.total).toBe(2);
    expect(east.counts.firing).toBe(1);
    expect(east.status).toBe("fire");
    expect(east.children).toHaveLength(0);
    expect(east.resources).toHaveLength(2);
  });

  it("puts firing groups first", () => {
    const groups = buildGroups(resources, ["location"]);
    expect(groups[0]!.value).toBe("eastus");
    expect(groups[0]!.status).toBe("fire");
  });

  it("stays healthy when evaluated resources are healthy despite unknowns", () => {
    const groups = buildGroups(resources, ["location"]);
    const west = groups.find((g) => g.value === "westus")!;
    expect(west.counts.healthy).toBe(1);
    expect(west.counts.errored).toBe(1);
    expect(west.status).toBe("ok");
  });

  it("is unknown only when nothing in the group evaluated", () => {
    const allUnknown = [
      res({ key: "u1", dimensions: { location: "ne" }, status: "error", message: "x" }),
      res({ key: "u2", dimensions: { location: "ne" }, status: "no_data" }),
    ];
    const groups = buildGroups(allUnknown, ["location"]);
    expect(groups[0]!.status).toBe("unknown");
  });

  it("returns no groups when the hierarchy is empty", () => {
    expect(buildGroups(resources, [])).toHaveLength(0);
  });
});

describe("buildGroups (nested)", () => {
  it("nests by location then SddcID, leaves live on the deepest level", () => {
    const groups = buildGroups(resources, ["location", "SddcID"]);
    expect(groups).toHaveLength(2);
    const east = groups.find((g) => g.value === "eastus")!;
    expect(east.resources).toHaveLength(0);
    expect(east.children).toHaveLength(2);
    expect(east.counts.total).toBe(2);
    const firingChild = east.children.find((c) => c.status === "fire")!;
    expect(firingChild.value).toBe("b");
    expect(firingChild.resources).toHaveLength(1);
    expect(firingChild.children).toHaveLength(0);
  });

  it("rolls a firing leaf up to fire at every ancestor level", () => {
    const groups = buildGroups(resources, ["location", "SddcID"]);
    expect(groups[0]!.value).toBe("eastus");
    expect(groups[0]!.status).toBe("fire");
    expect(groups[0]!.children[0]!.status).toBe("fire");
  });
});

describe("toReportModel grouping", () => {
  it("attaches nested groups from the envelope hierarchy by default", () => {
    const m = toReportModel(envelope({ groupHierarchy: ["location", "SddcID"] }));
    expect(m.groupHierarchy).toEqual(["location", "SddcID"]);
    expect(m.groups).toHaveLength(2);
    expect(m.groups[0]!.children.length).toBeGreaterThan(0);
  });

  it("produces no groups when asked for none", () => {
    const m = toReportModel(envelope(), "none");
    expect(m.groupHierarchy).toEqual([]);
    expect(m.groups).toHaveLength(0);
  });
});
