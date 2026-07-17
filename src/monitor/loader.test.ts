import { describe, it, expect } from "vitest";
import { loadMonitor, type LoaderDeps } from "./loader.js";

const monA = JSON.stringify({ id: "guid-a", name: "Alpha Monitor", tenant: "SkyLinkPROD" });
const monB = JSON.stringify({ id: "guid-b", name: "Beta Monitor", tenant: "SkyLinkPROD" });

describe("loadMonitor", () => {
  it("loads directly from an existing path", async () => {
    const deps: LoaderDeps = {
      env: {},
      existsFn: async (p) => p === "./mon.json",
      readFileFn: async () => monA,
    };
    const r = await loadMonitor("./mon.json", deps);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.name).toBe("Alpha Monitor");
      expect(r.value.tenant).toBe("SkyLinkPROD");
      expect(r.value.path).toBe("./mon.json");
    }
  });

  it("resolves a guid under GENEVA_REPO_PATH/MonitorsV2", async () => {
    const guid = "00000000-0000-0000-0000-000000000000";
    const deps: LoaderDeps = {
      env: { GENEVA_REPO_PATH: "/repo" },
      existsFn: async (p) => p.includes(guid),
      readFileFn: async () => monA,
    };
    const r = await loadMonitor(guid, deps);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.id).toBe("guid-a");
  });

  it("errors on a guid when the repo path is unset", async () => {
    const r = await loadMonitor("00000000-0000-0000-0000-000000000000", {
      env: {},
      existsFn: async () => false,
    });
    expect(r.ok).toBe(false);
  });

  it("resolves a unique monitor by name", async () => {
    const deps: LoaderDeps = {
      env: { GENEVA_REPO_PATH: "/repo" },
      existsFn: async () => false,
      listJsonFn: async () => ["/repo/MonitorsV2/a.json", "/repo/MonitorsV2/b.json"],
      readFileFn: async (p) => (p.endsWith("a.json") ? monA : monB),
    };
    const r = await loadMonitor("Beta Monitor", deps);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.id).toBe("guid-b");
  });

  it("errors when a name matches nothing", async () => {
    const deps: LoaderDeps = {
      env: { GENEVA_REPO_PATH: "/repo" },
      existsFn: async () => false,
      listJsonFn: async () => ["/repo/MonitorsV2/a.json"],
      readFileFn: async () => monA,
    };
    const r = await loadMonitor("Nope", deps);
    expect(r.ok).toBe(false);
  });

  it("errors when a name is ambiguous", async () => {
    const deps: LoaderDeps = {
      env: { GENEVA_REPO_PATH: "/repo" },
      existsFn: async () => false,
      listJsonFn: async () => ["/repo/MonitorsV2/a.json", "/repo/MonitorsV2/a2.json"],
      readFileFn: async () => monA,
    };
    const r = await loadMonitor("Alpha Monitor", deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("ambiguous");
  });
});
