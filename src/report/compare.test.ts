import { describe, it, expect } from "vitest";
import { compareEnvelopes } from "./compare.js";
import type { SimulationEnvelopeV1, ResourceResult } from "./envelope.js";

function res(over: Partial<ResourceResult> & { key: string }): ResourceResult {
  return { dimensions: { SddcID: over.key }, status: "healthy", severity: null, firingCount: 0, message: null, ...over };
}

function envelope(resources: ResourceResult[]): SimulationEnvelopeV1 {
  const firing = resources.filter((r) => r.status === "firing").length;
  return {
    schemaVersion: "1",
    executionStatus: "complete",
    verdict: firing > 0 ? "would_fire" : "would_not_fire",
    provenance: {
      monitorId: "m", monitorName: "M", monitorVersion: null, contentHash: "h",
      tenant: "T", windowStartUtc: "a", windowEndUtc: "b", source: "geneva-preview",
      homeStamp: "s", generatedAtUtc: "g",
    },
    summary: { totalResources: resources.length, firingResources: firing, healthyResources: 0, noDataResources: 0, erroredResources: 0 },
    resources,
    decisionTraces: [],
    diagnostics: [],
  };
}

function diffOf(baseRes: ResourceResult[], changeRes: ResourceResult[]) {
  const c = compareEnvelopes(
    { ref: "main", envelope: envelope(baseRes) },
    { ref: "feature", envelope: envelope(changeRes) },
  );
  return c;
}

function typeOf(baseRes: ResourceResult[], changeRes: ResourceResult[], key: string) {
  return diffOf(baseRes, changeRes).diff.resourceDiffs.find((d) => d.key === key)?.diffType;
}

describe("compareEnvelopes classification", () => {
  it("new_resource when present only in change", () => {
    expect(typeOf([], [res({ key: "a" })], "a")).toBe("new_resource");
  });

  it("missing when present only in base", () => {
    expect(typeOf([res({ key: "a" })], [], "a")).toBe("missing");
  });

  it("new_firing when change fires and base did not", () => {
    expect(typeOf([res({ key: "a", status: "healthy" })], [res({ key: "a", status: "firing", severity: 3 })], "a")).toBe("new_firing");
  });

  it("new_firing when change fires even if base side was error", () => {
    expect(typeOf([res({ key: "a", status: "error", message: "x" })], [res({ key: "a", status: "firing", severity: 2 })], "a")).toBe("new_firing");
  });

  it("resolved only when change is known healthy", () => {
    expect(typeOf([res({ key: "a", status: "firing", severity: 3 })], [res({ key: "a", status: "healthy" })], "a")).toBe("resolved");
  });

  it("indeterminate when a firing base becomes error on change", () => {
    expect(typeOf([res({ key: "a", status: "firing", severity: 3 })], [res({ key: "a", status: "error", message: "x" })], "a")).toBe("indeterminate");
  });

  it("indeterminate when a firing base becomes no_data on change", () => {
    expect(typeOf([res({ key: "a", status: "firing", severity: 3 })], [res({ key: "a", status: "no_data" })], "a")).toBe("indeterminate");
  });

  it("severity_up when change is more severe (lower number)", () => {
    expect(typeOf([res({ key: "a", status: "firing", severity: 3 })], [res({ key: "a", status: "firing", severity: 1 })], "a")).toBe("severity_up");
  });

  it("severity_down when change is less severe", () => {
    expect(typeOf([res({ key: "a", status: "firing", severity: 1 })], [res({ key: "a", status: "firing", severity: 3 })], "a")).toBe("severity_down");
  });

  it("unchanged when both healthy", () => {
    expect(typeOf([res({ key: "a", status: "healthy" })], [res({ key: "a", status: "healthy" })], "a")).toBe("unchanged");
  });
});

describe("compareEnvelopes summary", () => {
  it("counts firing totals, delta, new and resolved", () => {
    const base = [res({ key: "a", status: "firing", severity: 3 }), res({ key: "b", status: "healthy" })];
    const change = [res({ key: "a", status: "healthy" }), res({ key: "b", status: "firing", severity: 2 })];
    const s = diffOf(base, change).diff.summary;
    expect(s.baseFiring).toBe(1);
    expect(s.changeFiring).toBe(1);
    expect(s.firingsDelta).toBe(0);
    expect(s.newFirings).toBe(1);
    expect(s.resolvedFirings).toBe(1);
  });

  it("counts a firing new_resource as a new firing", () => {
    const s = diffOf([], [res({ key: "n", status: "firing", severity: 3 })]).diff.summary;
    expect(s.newResource).toBe(1);
    expect(s.newFirings).toBe(1);
  });

  it("does not count an indeterminate change as resolved", () => {
    const s = diffOf([res({ key: "a", status: "firing", severity: 3 })], [res({ key: "a", status: "error", message: "x" })]).diff.summary;
    expect(s.resolvedFirings).toBe(0);
    expect(s.indeterminate).toBe(1);
  });

  it("sorts worst-first (new_firing before resolved)", () => {
    const base = [res({ key: "keep", status: "firing", severity: 3 }), res({ key: "z", status: "healthy" })];
    const change = [res({ key: "keep", status: "healthy" }), res({ key: "z", status: "firing", severity: 1 })];
    const diffs = diffOf(base, change).diff.resourceDiffs;
    expect(diffs[0]!.diffType).toBe("new_firing");
  });
});
