import { describe, it, expect } from "vitest";
import { runDoctor } from "./doctor.js";
import { ok, err } from "../util/result.js";
import type { AuthSession } from "../geneva/auth.js";

const authCtx: AuthSession = {
  mode: "bearer",
  headers: () => ({}),
  refresh: async () => err("n/a"),
  hostFor: (s) => s,
};

describe("runDoctor", () => {
  it("reports ready when auth and reachability pass", async () => {
    const report = await runDoctor({
      env: { GENEVA_REPO_PATH: "/repo" },
      resolveAuth: async () => ok(authCtx),
      resolveHomeStamp: async () => ok("prod5.prod.microsoftmetrics.com"),
      existsFn: async () => true,
    });
    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.name === "geneva-auth")?.ok).toBe(true);
    expect(report.checks.find((c) => c.name === "monitor-repo")?.ok).toBe(true);
  });

  it("is not ready when auth fails and skips reachability", async () => {
    const report = await runDoctor({
      env: {},
      resolveAuth: async () => err("no az"),
      resolveHomeStamp: async () => ok("x"),
      existsFn: async () => false,
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.name === "geneva-reachable")?.detail).toContain("skipped");
  });

  it("stays ready when only the optional monitor-repo check fails", async () => {
    const report = await runDoctor({
      env: {},
      resolveAuth: async () => ok(authCtx),
      resolveHomeStamp: async () => ok("stamp"),
      existsFn: async () => false,
    });
    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.name === "monitor-repo")?.ok).toBe(false);
  });
});
