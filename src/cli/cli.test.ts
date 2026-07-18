import { describe, it, expect } from "vitest";
import { parseArgs } from "./parse-args.js";
import { EXIT, exitCodeFor } from "./exit-codes.js";
import type { SimulationEnvelopeV1 } from "../report/envelope.js";

const NOW = Date.UTC(2026, 6, 17, 12, 0, 0);

describe("parseArgs", () => {
  it("returns help with no args", () => {
    expect(parseArgs([]).kind).toBe("help");
  });

  it("parses a test command with a default 6h window", () => {
    const p = parseArgs(["test", "mon.json"], NOW);
    expect(p.kind).toBe("test");
    if (p.kind !== "test") return;
    expect(p.options.monitor).toBe("mon.json");
    expect(p.options.endMs).toBe(NOW);
    expect(p.options.startMs).toBe(NOW - 21_600_000);
    expect(p.options.open).toBe(true);
    expect(p.options.format).toBe("html");
  });

  it("honors a named time range", () => {
    const p = parseArgs(["test", "m", "--time-range", "1h"], NOW);
    if (p.kind !== "test") throw new Error("expected test");
    expect(p.options.startMs).toBe(NOW - 3_600_000);
  });

  it("parses an absolute window", () => {
    const p = parseArgs(["test", "m", "--start", "2026-07-17T00:00:00Z", "--end", "2026-07-17T06:00:00Z"], NOW);
    if (p.kind !== "test") throw new Error("expected test");
    expect(p.options.startMs).toBe(Date.UTC(2026, 6, 17, 0, 0, 0));
    expect(p.options.endMs).toBe(Date.UTC(2026, 6, 17, 6, 0, 0));
  });

  it("rejects combining a range with an absolute window", () => {
    const p = parseArgs(["test", "m", "--time-range", "1h", "--start", "2026-07-17T00:00:00Z", "--end", "2026-07-17T06:00:00Z"], NOW);
    expect(p.kind).toBe("error");
  });

  it("rejects only one absolute bound", () => {
    const p = parseArgs(["test", "m", "--start", "2026-07-17T00:00:00Z"], NOW);
    expect(p.kind).toBe("error");
  });

  it("rejects an end at or before the start", () => {
    const p = parseArgs(["test", "m", "--start", "2026-07-17T06:00:00Z", "--end", "2026-07-17T00:00:00Z"], NOW);
    expect(p.kind).toBe("error");
  });

  it("captures --no-open, --fail-on-fire, --tenant, --report, --format", () => {
    const p = parseArgs(["test", "m", "--no-open", "--fail-on-fire", "--tenant", "T", "--report", "out.html", "--format", "md"], NOW);
    if (p.kind !== "test") throw new Error("expected test");
    expect(p.options.open).toBe(false);
    expect(p.options.failOnFire).toBe(true);
    expect(p.options.tenant).toBe("T");
    expect(p.options.reportPath).toBe("out.html");
    expect(p.options.format).toBe("md");
  });

  it("captures --group-by and defaults it to null", () => {
    const grouped = parseArgs(["test", "m", "--group-by", "role"], NOW);
    if (grouped.kind !== "test") throw new Error("expected test");
    expect(grouped.options.groupBy).toBe("role");
    const def = parseArgs(["test", "m"], NOW);
    if (def.kind !== "test") throw new Error("expected test");
    expect(def.options.groupBy).toBeNull();
  });

  it("rejects an unknown flag and unknown format", () => {
    expect(parseArgs(["test", "m", "--bogus"], NOW).kind).toBe("error");
    expect(parseArgs(["test", "m", "--format", "pdf"], NOW).kind).toBe("error");
  });

  it("parses doctor and doctor --json", () => {
    expect(parseArgs(["doctor"]).kind).toBe("doctor");
    const p = parseArgs(["doctor", "--json"]);
    expect(p.kind === "doctor" && p.json).toBe(true);
  });

  it("parses serve with defaults and overrides", () => {
    const def = parseArgs(["serve"]);
    expect(def.kind).toBe("serve");
    if (def.kind !== "serve") throw new Error("expected serve");
    expect(def.options.port).toBe(7071);
    expect(def.options.host).toBe("127.0.0.1");
    expect(def.options.open).toBe(true);

    const custom = parseArgs(["serve", "--port", "8080", "--host", "0.0.0.0", "--no-open"]);
    if (custom.kind !== "serve") throw new Error("expected serve");
    expect(custom.options.port).toBe(8080);
    expect(custom.options.open).toBe(false);
  });

  it("rejects an invalid serve port", () => {
    expect(parseArgs(["serve", "--port", "notaport"]).kind).toBe("error");
    expect(parseArgs(["serve", "--port", "99999"]).kind).toBe("error");
  });
});

function env(over: Partial<SimulationEnvelopeV1>): SimulationEnvelopeV1 {
  return {
    schemaVersion: "1",
    executionStatus: "complete",
    verdict: "would_not_fire",
    provenance: {
      monitorId: "m", monitorName: "m", monitorVersion: null, contentHash: "h",
      tenant: "T", windowStartUtc: "a", windowEndUtc: "b", source: "geneva-preview",
      homeStamp: "s", generatedAtUtc: "g",
    },
    summary: { totalResources: 0, firingResources: 0, healthyResources: 0, noDataResources: 0, erroredResources: 0 },
    resources: [], decisionTraces: [], diagnostics: [],
    ...over,
  };
}

describe("exitCodeFor", () => {
  it("returns ok for a clean would_not_fire", () => {
    expect(exitCodeFor(env({}), false)).toBe(EXIT.ok);
  });

  it("returns firing only when --fail-on-fire is set", () => {
    const fire = env({ verdict: "would_fire", summary: { totalResources: 1, firingResources: 1, healthyResources: 0, noDataResources: 0, erroredResources: 0 }, resources: [{ key: "k", dimensions: {}, status: "firing", severity: 3, firingCount: 1, message: null }], decisionTraces: [{ evidenceId: "e", resourceKey: "k", conditionName: "sev3", firedAtUtc: "t", severity: 3, summary: "s", metrics: {} }] });
    expect(exitCodeFor(fire, false)).toBe(EXIT.ok);
    expect(exitCodeFor(fire, true)).toBe(EXIT.firing);
  });

  it("returns failed and indeterminate codes", () => {
    expect(exitCodeFor(env({ executionStatus: "failed", verdict: "indeterminate" }), false)).toBe(EXIT.failed);
    expect(exitCodeFor(env({ executionStatus: "partial", verdict: "indeterminate" }), false)).toBe(EXIT.indeterminate);
  });
});
