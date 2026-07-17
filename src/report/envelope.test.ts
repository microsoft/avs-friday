import { describe, it, expect } from "vitest";
import {
  simulationEnvelopeSchema,
  envelopeInvariantIssues,
  assertEnvelopeInvariants,
  type SimulationEnvelopeV1,
} from "./envelope.js";

function baseEnvelope(
  over: Partial<SimulationEnvelopeV1> = {},
): SimulationEnvelopeV1 {
  const env: SimulationEnvelopeV1 = {
    schemaVersion: "1",
    executionStatus: "complete",
    verdict: "would_not_fire",
    provenance: {
      monitorId: "mon-1",
      monitorName: "Test Monitor",
      monitorVersion: 3,
      contentHash: "abc123",
      tenant: "SkyLinkPROD",
      windowStartUtc: "2026-07-17T00:00:00.000Z",
      windowEndUtc: "2026-07-17T06:00:00.000Z",
      source: "geneva-preview",
      homeStamp: "prod5.prod.microsoftmetrics.com",
      generatedAtUtc: "2026-07-17T06:00:01.000Z",
    },
    summary: {
      totalResources: 0,
      firingResources: 0,
      healthyResources: 0,
      noDataResources: 0,
      erroredResources: 0,
    },
    resources: [],
    decisionTraces: [],
    diagnostics: [],
    ...over,
  };
  return env;
}

const firingResource = {
  key: "sddc-1",
  dimensions: { SddcID: "sddc-1", location: "eastus" },
  status: "firing" as const,
  severity: 3,
  firingCount: 1,
  message: null,
};

const firingTrace = {
  evidenceId: "ev-1",
  resourceKey: "sddc-1",
  conditionName: "sev3",
  firedAtUtc: "2026-07-17T01:00:00.000Z",
  severity: 3,
  summary: "Violation",
  metrics: { agentHeartbeats: 0 },
};

describe("envelope invariants", () => {
  it("accepts a clean would_not_fire complete run", () => {
    const parsed = simulationEnvelopeSchema.safeParse(baseEnvelope());
    expect(parsed.success).toBe(true);
  });

  it("rejects a failed run with a concrete verdict", () => {
    const issues = envelopeInvariantIssues(
      baseEnvelope({ executionStatus: "failed", verdict: "would_not_fire" }),
    );
    expect(issues).toContain("a failed run must have an indeterminate verdict");
  });

  it("rejects a complete run that is indeterminate", () => {
    const issues = envelopeInvariantIssues(
      baseEnvelope({ executionStatus: "complete", verdict: "indeterminate" }),
    );
    expect(issues).toContain(
      "a complete run must resolve to would_fire or would_not_fire",
    );
  });

  it("rejects would_fire with no decision trace", () => {
    const issues = envelopeInvariantIssues(
      baseEnvelope({
        verdict: "would_fire",
        resources: [firingResource],
        decisionTraces: [],
        summary: {
          totalResources: 1,
          firingResources: 1,
          healthyResources: 0,
          noDataResources: 0,
          erroredResources: 0,
        },
      }),
    );
    expect(issues).toContain("would_fire must cite at least one decision trace");
  });

  it("rejects would_fire with no firing resource", () => {
    const issues = envelopeInvariantIssues(
      baseEnvelope({ verdict: "would_fire", decisionTraces: [firingTrace] }),
    );
    expect(issues).toContain("would_fire must have at least one firing resource");
  });

  it("rejects a summary that disagrees with the resource list", () => {
    const issues = envelopeInvariantIssues(
      baseEnvelope({
        resources: [firingResource],
        summary: {
          totalResources: 0,
          firingResources: 0,
          healthyResources: 0,
          noDataResources: 0,
          erroredResources: 0,
        },
      }),
    );
    expect(issues).toContain(
      "summary.totalResources must match the resource count",
    );
  });

  it("accepts a valid would_fire envelope", () => {
    const env = baseEnvelope({
      verdict: "would_fire",
      resources: [firingResource],
      decisionTraces: [firingTrace],
      summary: {
        totalResources: 1,
        firingResources: 1,
        healthyResources: 0,
        noDataResources: 0,
        erroredResources: 0,
      },
    });
    expect(() => assertEnvelopeInvariants(env)).not.toThrow();
    expect(simulationEnvelopeSchema.safeParse(env).success).toBe(true);
  });

  it("rejects a non-finite severity through the schema", () => {
    const env = baseEnvelope();
    (env.resources as unknown[]).push({
      ...firingResource,
      status: "healthy",
      severity: Number.POSITIVE_INFINITY,
    });
    env.summary.totalResources = 1;
    env.summary.healthyResources = 1;
    expect(simulationEnvelopeSchema.safeParse(env).success).toBe(false);
  });
});
