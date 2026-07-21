import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { batchPreviewResultSchema } from "../geneva/models.js";
import { envelopeFromPreview, monitorContentHash, type PreviewContext } from "./from-preview.js";
import type { AcquisitionReport } from "../geneva/preview-client.js";

const healthyFixture = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../test/fixtures/preview-healthy.json", import.meta.url)), "utf8"),
);

type CtxOver = Partial<Omit<PreviewContext, "acquisition">> & {
  acquisition?: Partial<AcquisitionReport>;
};

function ctx(over: CtxOver = {}): PreviewContext {
  const { acquisition, ...rest } = over;
  return {
    monitor: { id: "mon-1", name: "ExampleMonitor", version: 3 },
    tenant: "SkyLinkPROD",
    homeStamp: "prod5.prod.microsoftmetrics.com",
    contentHash: "hash123",
    windowStartMs: Date.UTC(2026, 6, 17, 0, 0, 0),
    windowEndMs: Date.UTC(2026, 6, 17, 6, 0, 0),
    generatedAtMs: Date.UTC(2026, 6, 17, 6, 0, 1),
    topologyHierarchy: [],
    ...rest,
    acquisition: {
      requestedCombinations: 3,
      batchErrors: [],
      failedCombinations: [],
      ...acquisition,
    },
  };
}

function firingBatch() {
  return batchPreviewResultSchema.parse({
    combinationResult: [
      {
        dimensionCombination: [
          { k: "SddcID", v: "sddc-x" },
          { k: "location", v: "eastus" },
        ],
        message: null,
        evaluatedValue: [
          {
            timestamp: "2026-07-17T01:00:00.000Z",
            eventEvaluatedResult: [{ eventName: "agentHeartbeats", value: 0, eventId: null }],
            alertConditionResult: [
              { name: "sev3", violated: true, alertConditionSummary: "Violation: heartbeats 0 < 1" },
            ],
            evaluatedResult: { healthStatus: 3, severity: 3, alertSeverity: 3, evaluatedValue: 1 },
          },
        ],
      },
    ],
  });
}

describe("envelopeFromPreview", () => {
  it("maps real healthy preview data to a complete would_not_fire verdict", () => {
    const batch = batchPreviewResultSchema.parse(healthyFixture);
    const env = envelopeFromPreview(batch, ctx());
    expect(env.executionStatus).toBe("complete");
    expect(env.verdict).toBe("would_not_fire");
    expect(env.summary.totalResources).toBe(3);
    expect(env.summary.firingResources).toBe(0);
    expect(env.resources.every((r) => r.status === "healthy")).toBe(true);
    expect(env.decisionTraces).toHaveLength(0);
  });

  it("accounts for unevaluated combinations as error resources so the total matches the request", () => {
    const batch = batchPreviewResultSchema.parse(healthyFixture);
    const env = envelopeFromPreview(
      batch,
      ctx({
        acquisition: {
          requestedCombinations: 5,
          batchErrors: ["query_error 500: Array dimensions exceeded supported range"],
          failedCombinations: [
            { combination: { SddcID: "missing-1", location: "eastus" }, reason: "timeout after 120s — Geneva is slow or throttling; retry shortly" },
            { combination: { SddcID: "missing-2", location: "westus" }, reason: "timeout after 120s — Geneva is slow or throttling; retry shortly" },
          ],
        },
      }),
    );
    expect(env.summary.totalResources).toBe(5);
    expect(env.summary.healthyResources).toBe(3);
    expect(env.summary.erroredResources).toBe(2);
    expect(env.executionStatus).toBe("partial");
    expect(env.verdict).toBe("would_not_fire");
    expect(env.resources.filter((r) => r.status === "error")).toHaveLength(2);
    expect(env.resources.find((r) => r.status === "error")?.message).toContain("timeout after 120s");
  });

  it("maps a violation to would_fire with a decision trace and severity", () => {
    const env = envelopeFromPreview(firingBatch(), ctx({ acquisition: { requestedCombinations: 1, batchErrors: [] } }));
    expect(env.verdict).toBe("would_fire");
    expect(env.executionStatus).toBe("complete");
    expect(env.summary.firingResources).toBe(1);
    expect(env.decisionTraces).toHaveLength(1);
    const trace = env.decisionTraces[0]!;
    expect(trace.conditionName).toBe("sev3");
    expect(trace.severity).toBe(3);
    expect(trace.metrics).toEqual({ agentHeartbeats: 0 });
    expect(trace.evidenceId).toMatch(/^[0-9a-f]{16}$/);
  });

  it("marks a per-combination Geneva message as an errored resource in a partial run", () => {
    const batch = batchPreviewResultSchema.parse({
      combinationResult: [
        {
          dimensionCombination: [{ k: "SddcID", v: "sddc-ok" }],
          message: [],
          evaluatedValue: [
            {
              timestamp: "2026-07-17T01:00:00.000Z",
              eventEvaluatedResult: [],
              alertConditionResult: [{ name: "sev3", violated: false, alertConditionSummary: "ok" }],
              evaluatedResult: { healthStatus: 0, severity: 4, alertSeverity: 4, evaluatedValue: 0 },
            },
          ],
        },
        {
          dimensionCombination: [{ k: "SddcID", v: "sddc-e" }],
          message: "metric namespace not found",
          evaluatedValue: [],
        },
      ],
    });
    const env = envelopeFromPreview(batch, ctx({ acquisition: { requestedCombinations: 2, batchErrors: [] } }));
    expect(env.summary.erroredResources).toBe(1);
    expect(env.summary.healthyResources).toBe(1);
    expect(env.executionStatus).toBe("partial");
    expect(env.verdict).toBe("would_not_fire");
  });

  it("fails closed to indeterminate when every resource errored", () => {
    const batch = batchPreviewResultSchema.parse({
      combinationResult: [
        { dimensionCombination: [{ k: "SddcID", v: "sddc-e" }], message: "boom", evaluatedValue: [] },
      ],
    });
    const env = envelopeFromPreview(batch, ctx({ acquisition: { requestedCombinations: 1, batchErrors: [] } }));
    expect(env.executionStatus).toBe("failed");
    expect(env.verdict).toBe("indeterminate");
  });

  it("fails closed to indeterminate on zero evaluated resources", () => {
    const batch = batchPreviewResultSchema.parse({ combinationResult: [] });
    const env = envelopeFromPreview(batch, ctx({ acquisition: { requestedCombinations: 0, batchErrors: [] } }));
    expect(env.executionStatus).toBe("partial");
    expect(env.verdict).toBe("indeterminate");
    expect(env.diagnostics.some((d) => d.includes("0 evaluated resources"))).toBe(true);
  });

  it("fails to failed+indeterminate when acquisition errored and nothing came back", () => {
    const batch = batchPreviewResultSchema.parse({ combinationResult: [] });
    const env = envelopeFromPreview(batch, ctx({ acquisition: { requestedCombinations: 5, batchErrors: ["batch 1: auth_error 401"] } }));
    expect(env.executionStatus).toBe("failed");
    expect(env.verdict).toBe("indeterminate");
  });

  it("downgrades to partial when some batches errored but data came back", () => {
    const env = envelopeFromPreview(firingBatch(), ctx({ acquisition: { requestedCombinations: 2, batchErrors: ["batch 2: query_error 500"] } }));
    expect(env.executionStatus).toBe("partial");
    expect(env.verdict).toBe("would_fire");
  });

  it("monitorContentHash is stable and hex", () => {
    const h1 = monitorContentHash({ a: 1, b: 2 });
    const h2 = monitorContentHash({ a: 1, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{32}$/);
  });
});
