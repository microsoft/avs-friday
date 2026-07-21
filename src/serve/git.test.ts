import { describe, it, expect } from "vitest";
import { isSafeRef, listBranches, readMonitorAtRef, listMonitorsAtRef, resyncRepo, type GitDeps } from "./git.js";
import { ok, err, type Result } from "../util/result.js";

describe("isSafeRef", () => {
  it("accepts normal branch and commit refs", () => {
    expect(isSafeRef("main")).toBe(true);
    expect(isSafeRef("monitor-hub/feature-1")).toBe(true);
    expect(isSafeRef("origin/develop")).toBe(true);
    expect(isSafeRef("a1b2c3d4")).toBe(true);
  });

  it("rejects injection and traversal attempts", () => {
    expect(isSafeRef("main; rm -rf /")).toBe(false);
    expect(isSafeRef("main$(whoami)")).toBe(false);
    expect(isSafeRef("../etc/passwd")).toBe(false);
    expect(isSafeRef("-oProxyCommand=evil")).toBe(false);
    expect(isSafeRef("a b")).toBe(false);
    expect(isSafeRef("")).toBe(false);
  });
});

function gitStub(map: Record<string, string>): GitDeps {
  return {
    repoPath: "/repo",
    runGit: async (args) => {
      const key = args.join(" ");
      // resolveRef: bare "main" resolves; anything else fails.
      if (args[0] === "rev-parse") {
        return /(^| )main\^\{commit\}$/.test(key) ? ok("sha-main") : err("invalid object name");
      }
      const hit = Object.entries(map).find(([k]) => key.startsWith(k));
      return hit ? ok(hit[1]) : err(`no stub for: ${key}`);
    },
  };
}

const monitorA = JSON.stringify({ id: "guid-a", name: "Alpha", tenant: "SkyLinkPROD" });

describe("listBranches", () => {
  it("splits main and monitor-hub feature branches, dedups, current first", async () => {
    const deps = gitStub({
      "branch --show-current": "main",
      "branch --format": "main\nmonitor-hub/x\ndevelop",
      "branch -r": "origin/main\norigin/HEAD\norigin/release",
    });
    const r = await listBranches(deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.current).toBe("main");
    expect(r.value.featureBranches).toEqual(["monitor-hub/x"]);
    expect(r.value.branches).toContain("develop");
    expect(r.value.branches).toContain("release");
    expect(r.value.branches).not.toContain("origin/main");
  });

  it("errors when the repo path is unset", async () => {
    const r = await listBranches({ repoPath: undefined, runGit: async () => ok("") });
    expect(r.ok).toBe(false);
  });
});

describe("readMonitorAtRef", () => {
  const guid = "ab858bfc-74e3-4cdc-aebb-94cd0bc17f0a";

  it("reads and parses a monitor JSON at a ref", async () => {
    const deps = gitStub({ [`show main:MonitorsV2/${guid}.json`]: monitorA });
    const r = await readMonitorAtRef("main", guid, deps);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.name).toBe("Alpha");
  });

  it("resolves a remote-only branch via origin/ before reading", async () => {
    const deps: GitDeps = {
      repoPath: "/repo",
      runGit: async (args) => {
        const key = args.join(" ");
        if (args[0] === "rev-parse") {
          // bare name fails (remote-only branch), origin/ resolves
          return key.includes("origin/feature-x^{commit}") ? ok("sha-x") : err("invalid object name");
        }
        if (key.startsWith(`show origin/feature-x:MonitorsV2/${guid}.json`)) return ok(monitorA);
        return err(`no stub for: ${key}`);
      },
    };
    const r = await readMonitorAtRef("feature-x", guid, deps);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.name).toBe("Alpha");
  });

  it("rejects an unsafe ref before calling git", async () => {
    let called = false;
    const r = await readMonitorAtRef("main;evil", guid, { repoPath: "/repo", runGit: async () => { called = true; return ok(""); } });
    expect(r.ok).toBe(false);
    expect(called).toBe(false);
  });

  it("rejects a non-guid monitor id", async () => {
    const r = await readMonitorAtRef("main", "not-a-guid", { repoPath: "/repo", runGit: async () => ok(monitorA) });
    expect(r.ok).toBe(false);
  });
});

describe("listMonitorsAtRef", () => {
  const guid = "ab858bfc-74e3-4cdc-aebb-94cd0bc17f0a";

  it("lists monitors by reading each JSON at the ref", async () => {
    const deps = gitStub({
      "ls-tree --name-only main MonitorsV2/": `MonitorsV2/${guid}.json\nMonitorsV2/readme.md`,
      [`show main:MonitorsV2/${guid}.json`]: monitorA,
    });
    const r = await listMonitorsAtRef("main", deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toHaveLength(1);
    expect(r.value[0]).toEqual({ id: "guid-a", name: "Alpha" });
  });

  it("rejects an unsafe ref", async () => {
    const r = await listMonitorsAtRef("$(evil)", { repoPath: "/repo", runGit: async () => ok("") });
    expect(r.ok).toBe(false);
  });
});

describe("resyncRepo", () => {
  interface SyncOver {
    fetch?: Result<string, string>;
    branch?: string;
    dirty?: string;
    hasRemote?: boolean;
    merge?: Result<string, string>;
  }

  function syncStub(over: SyncOver = {}): GitDeps {
    const branch = over.branch ?? "main";
    return {
      repoPath: "/repo",
      runGit: async (args) => {
        const key = args.join(" ");
        if (key.startsWith("fetch")) return over.fetch ?? ok("");
        if (key === "branch --show-current") return ok(branch);
        if (key.startsWith("status --porcelain")) return ok(over.dirty ?? "");
        if (key.startsWith("rev-parse")) {
          return (over.hasRemote ?? true) ? ok("sha-remote") : ok("");
        }
        if (key.startsWith("merge --ff-only")) return over.merge ?? ok("Fast-forward");
        if (key.startsWith("branch --format")) return ok("main\nmonitor-hub/x");
        if (key.startsWith("branch -r")) return ok("origin/main\norigin/release");
        return err(`no stub: ${key}`);
      },
    };
  }

  it("fast-forwards the checked-out branch to its origin counterpart", async () => {
    const r = await resyncRepo(syncStub());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.pulled).toBe(true);
    expect(r.value.branchCount).toBe(3);
    expect(r.value.message).toContain("up to date on main");
  });

  it("does not fail on a local-only feature branch with no origin counterpart", async () => {
    const r = await resyncRepo(syncStub({ branch: "larab/feature", hasRemote: false }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.pulled).toBe(false);
    expect(r.value.message).toContain("no origin counterpart");
  });

  it("never touches a dirty working tree", async () => {
    const r = await resyncRepo(syncStub({ dirty: " M MonitorsV2/x.json" }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.pulled).toBe(false);
    expect(r.value.message).toContain("local changes");
  });

  it("leaves a detached HEAD as-is", async () => {
    const r = await resyncRepo(syncStub({ branch: "" }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.pulled).toBe(false);
    expect(r.value.message).toContain("detached HEAD");
  });

  it("reports divergence without forcing when fast-forward is impossible", async () => {
    const r = await resyncRepo(syncStub({ merge: err("Not possible to fast-forward, aborting.") }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.pulled).toBe(false);
    expect(r.value.message).toContain("diverged");
  });

  it("fails when the fetch fails", async () => {
    const r = await resyncRepo(syncStub({ fetch: err("could not resolve host github.com") }));
    expect(r.ok).toBe(false);
  });

  it("errors when the repo path is unset", async () => {
    const r = await resyncRepo({ repoPath: undefined, runGit: async () => ok("") });
    expect(r.ok).toBe(false);
  });
});
