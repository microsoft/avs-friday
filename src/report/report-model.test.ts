import { describe, it, expect } from "vitest";
import { toReportModel, buildGroups, resolveGroupBy } from "./report-model.js";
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

describe("resolveGroupBy", () => {
  it("defaults to location when present", () => {
    expect(resolveGroupBy(resources, null)).toBe("location");
  });

  it("honors an explicit dimension and disables on none", () => {
    expect(resolveGroupBy(resources, "SddcID")).toBe("SddcID");
    expect(resolveGroupBy(resources, "none")).toBeNull();
  });

  it("falls back to the first dimension when location is absent", () => {
    const noLoc = [res({ key: "z", dimensions: { role: "internal" } })];
    expect(resolveGroupBy(noLoc, null)).toBe("role");
  });
});

describe("buildGroups", () => {
  it("groups by the dimension and rolls up counts", () => {
    const groups = buildGroups(resources, "location");
    expect(groups).toHaveLength(2);
    const east = groups.find((g) => g.value === "eastus")!;
    expect(east.counts.total).toBe(2);
    expect(east.counts.firing).toBe(1);
    expect(east.status).toBe("fire");
  });

  it("puts firing groups first", () => {
    const groups = buildGroups(resources, "location");
    expect(groups[0]!.value).toBe("eastus");
    expect(groups[0]!.status).toBe("fire");
  });

  it("stays healthy when evaluated resources are healthy despite unknowns", () => {
    const groups = buildGroups(resources, "location");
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
    const groups = buildGroups(allUnknown, "location");
    expect(groups[0]!.status).toBe("unknown");
  });

  it("returns no groups when grouping is disabled", () => {
    expect(buildGroups(resources, null)).toHaveLength(0);
  });
});

describe("toReportModel grouping", () => {
  it("attaches groups and the group dimension by default", () => {
    const m = toReportModel(envelope());
    expect(m.groupDimension).toBe("location");
    expect(m.groups).toHaveLength(2);
  });

  it("produces no groups when asked for none", () => {
    const m = toReportModel(envelope(), "none");
    expect(m.groupDimension).toBeNull();
    expect(m.groups).toHaveLength(0);
  });
});
