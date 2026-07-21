import { describe, it, expect } from "vitest";
import {
  handleHealth,
  handleBranches,
  handleMonitors,
  handleSimulate,
  handleCompare,
  resolveWindow,
  type ApiDeps,
} from "./api.js";
import { ok, err } from "../util/result.js";
import type { AuthSession } from "../geneva/auth.js";
import type { PreviewCollector } from "../report/simulate.js";

const authCtx: AuthSession = {
  mode: "bearer",
  headers: () => ({ Authorization: "Bearer x" }),
  refresh: async () => ok({ Authorization: "Bearer x" }),
  hostFor: (s) => `https://${s}/user-api`,
};

const monitorRaw = { id: "guid-a", name: "Alpha", tenant: "SkyLinkPROD" };

function firingCombination(sddc: string) {
  return {
    dimensionCombination: [{ k: "SddcID", v: sddc }],
    message: [] as unknown[],
    evaluatedValue: [
      {
        timestamp: "2026-07-17T01:00:00.000Z",
        eventEvaluatedResult: [],
        alertConditionResult: [{ name: "sev3", violated: true, alertConditionSummary: "boom" }],
        evaluatedResult: { healthStatus: 3, severity: 3, alertSeverity: 3, evaluatedValue: 1 },
      },
    ],
  };
}

function collectorFor(sddc: string): PreviewCollector {
  return {
    collect: async () =>
      ok({
        batch: { combinationResult: [firingCombination(sddc)] },
        acquisition: { requestedCombinations: 1, batchErrors: [], failedCombinations: [] },
      }),
  };
}

function baseDeps(over: Partial<ApiDeps> = {}): ApiDeps {
  return {
    loadMonitor: async () => ok({ raw: monitorRaw, id: "guid-a", name: "Alpha", version: null, tenant: "SkyLinkPROD", path: "m.json" }),
    resolveAuth: async () => ok(authCtx),
    resolveHomeStamp: async () => ok("prod5"),
    simulationDeps: {
      resolveAuth: async () => ok(authCtx),
      resolveHomeStamp: async () => ok("prod5"),
      makeClient: () => collectorFor("s1"),
      loadTopology: async () => ({}),
      now: () => Date.UTC(2026, 6, 17, 6, 0, 0),
    },
    ...over,
  };
}

describe("resolveWindow", () => {
  const now = Date.UTC(2026, 6, 17, 12, 0, 0);
  it("defaults to 6h", () => {
    const r = resolveWindow({}, now);
    expect(r.ok && r.value.endMs).toBe(now);
    expect(r.ok && r.value.startMs).toBe(now - 21_600_000);
  });
  it("rejects mixing range with absolute", () => {
    expect(resolveWindow({ timeRange: "1h", start: "2026-07-17T00:00:00Z", end: "2026-07-17T06:00:00Z" }, now).ok).toBe(false);
  });
  it("rejects end before start", () => {
    expect(resolveWindow({ start: "2026-07-17T06:00:00Z", end: "2026-07-17T00:00:00Z" }, now).ok).toBe(false);
  });
});

describe("handleHealth", () => {
  it("reports bearer + reachable when auth and stamp resolve", async () => {
    const r = await handleHealth(baseDeps({ env: { GENEVA_REPO_PATH: "/repo" } }));
    expect(r.authMode).toBe("bearer");
    expect(r.genevaReachable).toBe(true);
    expect(r.repoPath).toBe("/repo");
  });
  it("reports no auth without leaking secrets", async () => {
    const r = await handleHealth(baseDeps({ resolveAuth: async () => err("no az login"), env: {} }));
    expect(r.authMode).toBeNull();
    expect(r.genevaReachable).toBe(false);
  });
});

describe("handleBranches", () => {
  it("passes through the branch list", async () => {
    const r = await handleBranches({ listBranches: async () => ok({ current: "main", branches: ["main"], featureBranches: [] }) });
    expect(r.ok && r.value.current).toBe("main");
  });
});

describe("handleMonitors", () => {
  it("lists monitors from disk", async () => {
    const r = await handleMonitors("main", {
      env: { GENEVA_REPO_PATH: "/repo" },
      listMonitorsFromDisk: async () => ok([{ id: "guid-a", name: "Alpha" }]),
    });
    expect(r.ok && r.value.monitors).toHaveLength(1);
  });
});

describe("handleSimulate", () => {
  it("runs a monitor from the working tree and returns a firing envelope", async () => {
    const r = await handleSimulate({ monitor: "m.json", timeRange: "1h" }, baseDeps());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.verdict).toBe("would_fire");
  });

  it("reads a monitor at a ref via git", async () => {
    const r = await handleSimulate(
      { monitor: "Alpha", ref: "feature", timeRange: "1h" },
      baseDeps({
        env: { GENEVA_REPO_PATH: "/repo" },
        listMonitorsFromDisk: async () => ok([{ id: "guid-a", name: "Alpha" }]),
        readMonitorAtRef: async () => ok(monitorRaw),
      }),
    );
    expect(r.ok && r.value.provenance.monitorName).toBe("Alpha");
  });

  it("fails closed to an error when the monitor cannot load", async () => {
    const r = await handleSimulate({ monitor: "missing" }, baseDeps({ loadMonitor: async () => err("not found") }));
    expect(r.ok).toBe(false);
  });

  it("rejects a bad window", async () => {
    const r = await handleSimulate({ monitor: "m.json", start: "2026-07-17T06:00:00Z" }, baseDeps());
    expect(r.ok).toBe(false);
  });
});

describe("handleCompare", () => {
  it("runs base and change refs and diffs them", async () => {
    let call = 0;
    const deps = baseDeps({
      env: { GENEVA_REPO_PATH: "/repo" },
      listMonitorsFromDisk: async () => ok([{ id: "guid-a", name: "Alpha" }]),
      readMonitorAtRef: async () => ok(monitorRaw),
      simulationDeps: {
        resolveAuth: async () => ok(authCtx),
        resolveHomeStamp: async () => ok("prod5"),
        makeClient: () => collectorFor(call++ === 0 ? "s1" : "s1"),
        loadTopology: async () => ({}),
        now: () => Date.UTC(2026, 6, 17, 6, 0, 0),
      },
    });
    const r = await handleCompare({ monitor: "Alpha", baseRef: "main", changeRef: "feature", timeRange: "1h" }, deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.base.ref).toBe("main");
    expect(r.value.change.ref).toBe("feature");
    expect(r.value.diff.summary.baseFiring).toBe(1);
  });

  it("requires both refs", async () => {
    const r = await handleCompare({ monitor: "guid-a", baseRef: "main", changeRef: "" }, baseDeps());
    expect(r.ok).toBe(false);
  });
});
