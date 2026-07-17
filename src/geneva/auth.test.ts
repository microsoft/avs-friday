import { describe, it, expect } from "vitest";
import { resolveAuth, resolveHomeStamp, type AuthSession } from "./auth.js";
import { ok, err } from "../util/result.js";

function fakeFetch(status: number, body: string): typeof fetch {
  return (async () =>
    ({
      ok: status >= 200 && status < 300,
      status,
      text: async () => body,
    }) as unknown as Response) as typeof fetch;
}

const longToken = (seed: string) => seed.padEnd(120, "x");

describe("resolveAuth", () => {
  it("prefers an env bearer token", async () => {
    const r = await resolveAuth({ env: { MDM_BEARER_TOKEN: "envtoken" }, runAz: async () => err("should not run") });
    expect(r.ok && r.value.mode).toBe("bearer");
    expect(r.ok && r.value.headers().Authorization).toBe("Bearer envtoken");
  });

  it("uses an az bearer token when no env token", async () => {
    const token = longToken("aztoken");
    const r = await resolveAuth({ env: {}, runAz: async () => ok(token) });
    expect(r.ok && r.value.mode).toBe("bearer");
    expect(r.ok && r.value.headers().Authorization).toBe(`Bearer ${token}`);
  });

  it("falls back to cookies when az fails", async () => {
    const r = await resolveAuth({
      env: {},
      runAz: async () => err("az missing"),
      readCookies: async () => JSON.stringify([{ name: "auth", value: "xyz" }]),
    });
    expect(r.ok && r.value.mode).toBe("cookie");
    expect(r.ok && r.value.headers().Cookie).toBe("auth=xyz");
  });

  it("errors when no auth is available", async () => {
    const r = await resolveAuth({ env: {}, runAz: async () => err("no az"), readCookies: async () => null });
    expect(r.ok).toBe(false);
  });

  it("bearer host targets the home stamp under user-api", async () => {
    const r = await resolveAuth({ env: { MDM_BEARER_TOKEN: "t" } });
    expect(r.ok && r.value.hostFor("prod5.prod.microsoftmetrics.com")).toBe(
      "https://prod5.prod.microsoftmetrics.com/user-api",
    );
  });

  it("refreshes an az bearer token by re-running az", async () => {
    let n = 0;
    const auth = await resolveAuth({ env: {}, runAz: async () => ok(longToken(`t${++n}`)) });
    expect(auth.ok).toBe(true);
    if (!auth.ok) return;
    const before = auth.value.headers().Authorization;
    const refreshed = await auth.value.refresh();
    expect(refreshed.ok).toBe(true);
    expect(auth.value.headers().Authorization).not.toBe(before);
  });

  it("cannot refresh an env token or cookies", async () => {
    const envAuth = await resolveAuth({ env: { MDM_BEARER_TOKEN: "envtoken" } });
    expect(envAuth.ok && (await envAuth.value.refresh()).ok).toBe(false);

    const cookieAuth = await resolveAuth({
      env: {},
      runAz: async () => err("no az"),
      readCookies: async () => JSON.stringify([{ name: "a", value: "b" }]),
    });
    expect(cookieAuth.ok && (await cookieAuth.value.refresh()).ok).toBe(false);
  });
});

describe("resolveHomeStamp", () => {
  const auth: AuthSession = {
    mode: "bearer",
    headers: () => ({}),
    refresh: async () => err("n/a"),
    hostFor: (s) => s,
  };

  it("uses the env override when set", async () => {
    const r = await resolveHomeStamp("SkyLinkPROD", auth, { env: { MDM_HOME_STAMP: "stampX" } });
    expect(r).toEqual(ok("stampX"));
  });

  it("parses the quoted stamp from the global endpoint", async () => {
    const r = await resolveHomeStamp("SkyLinkPROD", auth, {
      env: {},
      fetchFn: fakeFetch(200, '"prod5.prod.microsoftmetrics.com"'),
    });
    expect(r).toEqual(ok("prod5.prod.microsoftmetrics.com"));
  });

  it("errors on a non-200 from the global endpoint", async () => {
    const r = await resolveHomeStamp("SkyLinkPROD", auth, { env: {}, fetchFn: fakeFetch(404, "nope") });
    expect(r.ok).toBe(false);
  });
});
