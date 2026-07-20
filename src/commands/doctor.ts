import { access } from "node:fs/promises";
import { join } from "node:path";
import { resolveAuth as defaultResolveAuth, resolveHomeStamp as defaultResolveHomeStamp } from "../geneva/auth.js";
import { isOk } from "../util/result.js";
import { monitorListPath } from "../config.js";

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorDeps {
  env?: NodeJS.ProcessEnv;
  resolveAuth?: typeof defaultResolveAuth;
  resolveHomeStamp?: typeof defaultResolveHomeStamp;
  existsFn?: (p: string) => Promise<boolean>;
  probeTenant?: string;
}

async function defaultExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export async function runDoctor(deps: DoctorDeps = {}): Promise<DoctorReport> {
  const env = deps.env ?? process.env;
  const resolveAuth = deps.resolveAuth ?? defaultResolveAuth;
  const resolveHomeStamp = deps.resolveHomeStamp ?? defaultResolveHomeStamp;
  const existsFn = deps.existsFn ?? defaultExists;
  const tenant = deps.probeTenant ?? "SkyLinkPROD";
  const checks: DoctorCheck[] = [];

  const auth = await resolveAuth(deps);
  checks.push({
    name: "geneva-auth",
    ok: isOk(auth),
    detail: isOk(auth) ? `mode: ${auth.value.mode}` : auth.error,
  });

  if (isOk(auth)) {
    const stamp = await resolveHomeStamp(tenant, auth.value, deps);
    checks.push({
      name: "geneva-reachable",
      ok: isOk(stamp),
      detail: isOk(stamp) ? `${tenant} → ${stamp.value}` : stamp.error,
    });
  } else {
    checks.push({ name: "geneva-reachable", ok: false, detail: "skipped: no auth" });
  }

  const repo = monitorListPath(env);
  const repoOk = repo ? await existsFn(join(repo, "MonitorsV2")) : false;
  checks.push({
    name: "monitor-repo",
    ok: repoOk,
    detail: repo
      ? repoOk
        ? `${repo}/MonitorsV2 present`
        : `GENEVA_REPO_PATH set but MonitorsV2 missing at ${repo}`
      : "GENEVA_REPO_PATH unset (needed only for guid/name resolution, not for a path)",
  });

  const required = checks.filter((c) => c.name !== "monitor-repo");
  return { ok: required.every((c) => c.ok), checks };
}
