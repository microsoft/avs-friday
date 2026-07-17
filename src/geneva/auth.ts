import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { ok, err, type Result } from "../util/result.js";

/**
 * Geneva auth. Priority: env token > az bearer > cookies. Bearer is the
 * proven headless path and can be refreshed (re-run az) when Geneva signals a
 * stale token; env tokens and cookies are static and cannot refresh.
 */

export const MDM_SCOPE = "https://microsoftmetrics.com/user_impersonation";
const HOME_STAMP_URL = (account: string) =>
  `https://global.prod.microsoftmetrics.com/public/monitoringAccount/${encodeURIComponent(account)}/homeStamp`;

export type AuthMode = "bearer" | "cookie";

export interface AuthSession {
  mode: AuthMode;
  headers: () => Record<string, string>;
  refresh: () => Promise<Result<Record<string, string>, string>>;
  hostFor: (homeStamp: string) => string;
}

export interface AuthDeps {
  env?: NodeJS.ProcessEnv;
  runAz?: (args: string[]) => Promise<Result<string, string>>;
  fetchFn?: typeof fetch;
  readCookies?: () => Promise<string | null>;
}

function defaultRunAz(args: string[]): Promise<Result<string, string>> {
  const isWin = process.platform === "win32";
  const bin = isWin ? "az.cmd" : "az";
  return new Promise((resolve) => {
    execFile(bin, args, { windowsHide: true, shell: isWin }, (error, stdout) => {
      if (error) return resolve(err(error.message));
      resolve(ok(stdout.trim()));
    });
  });
}

async function defaultReadCookies(): Promise<string | null> {
  try {
    return await readFile(".geneva-cookies.json", "utf8");
  } catch {
    return null;
  }
}

async function getAzToken(
  runAz: (args: string[]) => Promise<Result<string, string>>,
): Promise<Result<string, string>> {
  const r = await runAz([
    "account",
    "get-access-token",
    "--scope",
    MDM_SCOPE,
    "--query",
    "accessToken",
    "-o",
    "tsv",
  ]);
  if (!r.ok) return err(r.error);
  if (r.value.length <= 100) return err("az returned an unexpectedly short token");
  return ok(r.value);
}

const bearerHeaders = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
});

function cookieHeaderValue(rawJson: string): string | null {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const list = Array.isArray(parsed)
      ? (parsed as Array<{ name?: string; value?: string }>)
      : [];
    const pairs = list.filter((c) => c.name && c.value).map((c) => `${c.name}=${c.value}`);
    return pairs.length > 0 ? pairs.join("; ") : null;
  } catch {
    return null;
  }
}

function azBearerSession(
  runAz: (args: string[]) => Promise<Result<string, string>>,
  initialToken: string,
): AuthSession {
  let token = initialToken;
  return {
    mode: "bearer",
    headers: () => bearerHeaders(token),
    refresh: async () => {
      const r = await getAzToken(runAz);
      if (!r.ok) return err(r.error);
      token = r.value;
      return ok(bearerHeaders(token));
    },
    hostFor: (homeStamp) => `https://${homeStamp}/user-api`,
  };
}

function staticBearerSession(token: string): AuthSession {
  return {
    mode: "bearer",
    headers: () => bearerHeaders(token),
    refresh: async () => err("MDM_BEARER_TOKEN is fixed and cannot be refreshed; supply a fresh token"),
    hostFor: (homeStamp) => `https://${homeStamp}/user-api`,
  };
}

function cookieSession(cookie: string): AuthSession {
  const headers = { Cookie: cookie, "Content-Type": "application/json" };
  return {
    mode: "cookie",
    headers: () => headers,
    refresh: async () => err("cookie auth cannot refresh; run `az login` for headless bearer auth"),
    hostFor: () => "https://portal.microsoftgeneva.com/user-api",
  };
}

export async function resolveAuth(deps: AuthDeps = {}): Promise<Result<AuthSession, string>> {
  const env = deps.env ?? process.env;
  const runAz = deps.runAz ?? defaultRunAz;
  const readCookies = deps.readCookies ?? defaultReadCookies;

  const envToken = env.MDM_BEARER_TOKEN;
  if (envToken && envToken.length > 0) {
    return ok(staticBearerSession(envToken));
  }

  const az = await getAzToken(runAz);
  if (az.ok) {
    return ok(azBearerSession(runAz, az.value));
  }

  const cookies = await readCookies();
  if (cookies) {
    const header = cookieHeaderValue(cookies);
    if (header) return ok(cookieSession(header));
  }

  return err(
    "no Geneva auth: run `az login` (bearer) or place .geneva-cookies.json in the working directory",
  );
}

export async function resolveHomeStamp(
  account: string,
  auth: AuthSession,
  deps: AuthDeps = {},
): Promise<Result<string, string>> {
  const env = deps.env ?? process.env;
  if (env.MDM_HOME_STAMP && env.MDM_HOME_STAMP.length > 0) {
    return ok(env.MDM_HOME_STAMP);
  }
  const fetchFn = deps.fetchFn ?? fetch;
  try {
    const res = await fetchFn(HOME_STAMP_URL(account), { headers: auth.headers() });
    if (!res.ok) return err(`home stamp lookup failed: HTTP ${res.status}`);
    const stamp = (await res.text()).trim().replace(/^"|"$/g, "");
    if (!stamp) return err("home stamp lookup returned empty");
    return ok(stamp);
  } catch (e) {
    return err(`home stamp lookup error: ${(e as Error).message}`);
  }
}
