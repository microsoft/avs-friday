import { describe, it, expect } from "vitest";
import { runTest, type TestDeps, type PreviewCollector } from "./test.js";
import type { TestOptions } from "../cli/parse-args.js";
import { ok, err } from "../util/result.js";
import type { LoadedMonitor } from "../monitor/loader.js";
import type { AuthSession } from "../geneva/auth.js";

const monitor: LoadedMonitor = {
  raw: { id: "mon-1", name: "M", tenant: "SkyLinkPROD" },
  id: "mon-1",
  name: "M",
  version: null,
  tenant: "SkyLinkPROD",
  path: "mon.json",
};

const authCtx: AuthSession = {
  mode: "bearer",
  headers: () => ({ Authorization: "Bearer x" }),
  refresh: async () => ok({ Authorization: "Bearer y" }),
  hostFor: (s) => `https://${s}/user-api`,
};

function options(over: Partial<TestOptions> = {}): TestOptions {
  return {
    monitor: "mon.json",
    startMs: Date.UTC(2026, 6, 17, 0, 0, 0),
    endMs: Date.UTC(2026, 6, 17, 6, 0, 0),
    tenant: null,
    reportPath: null,
    open: false,
    failOnFire: false,
    format: "html",
    groupBy: null,
    ...over,
  };
}

const firingCombination = {
  dimensionCombination: [{ k: "SddcID", v: "s1" }],
  message: [] as unknown[],
  evaluatedValue: [
    {
      timestamp: "2026-07-17T01:00:00.000Z",
      eventEvaluatedResult: [{ eventName: "hb", value: 0, eventId: null }],
      alertConditionResult: [{ name: "sev3", violated: true, alertConditionSummary: "boom" }],
      evaluatedResult: { healthStatus: 3, severity: 3, alertSeverity: 3, evaluatedValue: 1 },
    },
  ],
};

function harness(over: Partial<TestDeps> = {}) {
  const files = new Map<string, string>();
  const opened: string[] = [];
  const collector: PreviewCollector = {
    collect: async () =>
      ok({
        batch: { combinationResult: [firingCombination] },
        acquisition: { requestedCombinations: 1, batchErrors: [], failedCombinations: [] },
      }),
  };
  const deps: TestDeps = {
    loadMonitor: async () => ok(monitor),
    resolveAuth: async () => ok(authCtx),
    resolveHomeStamp: async () => ok("prod5.prod.microsoftmetrics.com"),
    makeClient: () => collector,
    writeFile: async (p, d) => void files.set(p, d),
    openFile: async (p) => void opened.push(p),
    now: () => Date.UTC(2026, 6, 17, 6, 0, 1),
    log: () => {},
    loadTopology: async () => ({}),
    ...over,
  };
  return { files, opened, deps };
}

describe("runTest", () => {
  it("produces a would_fire envelope and writes html + json sidecar", async () => {
    const { files, deps } = harness();
    const out = await runTest(options(), deps);
    expect(out.envelope?.verdict).toBe("would_fire");
    expect(out.exitCode).toBe(0);
    expect(files.has("friday-report.html")).toBe(true);
    expect(files.has("friday-report.json")).toBe(true);
    expect(files.get("friday-report.html")).toContain("WOULD FIRE");
  });

  it("returns exit 1 with --fail-on-fire on a firing monitor", async () => {
    const { deps } = harness();
    const out = await runTest(options({ failOnFire: true }), deps);
    expect(out.exitCode).toBe(1);
  });

  it("opens the html report only when open is set", async () => {
    const { opened, deps } = harness();
    await runTest(options({ open: true }), deps);
    expect(opened).toEqual(["friday-report.html"]);
  });

  it("fails closed to exit 2 when auth cannot be resolved, still writing a report", async () => {
    const { files, deps } = harness({ resolveAuth: async () => err("no az login") });
    const out = await runTest(options(), deps);
    expect(out.exitCode).toBe(2);
    expect(out.envelope?.executionStatus).toBe("failed");
    expect(out.envelope?.verdict).toBe("indeterminate");
    expect(files.get("friday-report.html")).toContain("no az login");
  });

  it("returns exit 2 with stderr and no report when the monitor cannot load", async () => {
    const { files, deps } = harness({ loadMonitor: async () => err("bad path") });
    const out = await runTest(options(), deps);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toBe("bad path");
    expect(out.envelope).toBeNull();
    expect(files.size).toBe(0);
  });

  it("writes only json when format is json", async () => {
    const { files, deps } = harness();
    await runTest(options({ format: "json" }), deps);
    expect([...files.keys()]).toEqual(["friday-report.json"]);
  });
});
