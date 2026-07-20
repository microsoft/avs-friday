import { readFile } from "node:fs/promises";
import { access, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ok, err, type Result } from "../util/result.js";
import { monitorListPath } from "../config.js";

export interface LoadedMonitor {
  raw: Record<string, unknown>;
  id: string;
  name: string;
  version: string | number | null;
  tenant: string;
  path: string | null;
}

export interface LoaderDeps {
  env?: NodeJS.ProcessEnv;
  readFileFn?: (p: string) => Promise<string>;
  existsFn?: (p: string) => Promise<boolean>;
  listJsonFn?: (dir: string) => Promise<string[]>;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function defaultExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function defaultListJson(dir: string): Promise<string[]> {
  const entries = await readdir(dir);
  return entries.filter((e) => e.toLowerCase().endsWith(".json")).map((e) => join(dir, e));
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function toMonitor(raw: Record<string, unknown>, path: string | null): LoadedMonitor {
  const id = str(raw.id) ?? "";
  return {
    raw,
    id,
    name: str(raw.name) ?? id,
    version:
      typeof raw.version === "string" || typeof raw.version === "number" ? raw.version : null,
    tenant: str(raw.tenant) ?? "",
    path,
  };
}

function parseMonitor(text: string, path: string | null): Result<LoadedMonitor, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return err(`invalid monitor JSON${path ? ` at ${path}` : ""}: ${(e as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null) {
    return err("monitor JSON must be an object");
  }
  return ok(toMonitor(parsed as Record<string, unknown>, path));
}

export async function loadMonitor(
  spec: string,
  deps: LoaderDeps = {},
): Promise<Result<LoadedMonitor, string>> {
  const env = deps.env ?? process.env;
  const readFileFn = deps.readFileFn ?? ((p) => readFile(p, "utf8"));
  const existsFn = deps.existsFn ?? defaultExists;
  const listJsonFn = deps.listJsonFn ?? defaultListJson;

  if (await existsFn(spec)) {
    return parseMonitor(await readFileFn(spec), spec);
  }

  const repo = monitorListPath(env);
  if (GUID.test(spec)) {
    if (!repo) return err("GENEVA_REPO_PATH is not set; cannot resolve a monitor by guid");
    const path = join(repo, "MonitorsV2", `${spec}.json`);
    if (!(await existsFn(path))) return err(`monitor ${spec} not found at ${path}`);
    return parseMonitor(await readFileFn(path), path);
  }

  if (!repo) return err("GENEVA_REPO_PATH is not set; cannot resolve a monitor by name");
  return resolveByName(spec, join(repo, "MonitorsV2"), readFileFn, listJsonFn);
}

async function resolveByName(
  name: string,
  dir: string,
  readFileFn: (p: string) => Promise<string>,
  listJsonFn: (dir: string) => Promise<string[]>,
): Promise<Result<LoadedMonitor, string>> {
  const files = await listJsonFn(dir);
  const matches: LoadedMonitor[] = [];
  for (const file of files) {
    const parsed = parseMonitor(await readFileFn(file), file);
    if (parsed.ok && parsed.value.name.toLowerCase() === name.toLowerCase()) {
      matches.push(parsed.value);
    }
  }
  if (matches.length === 0) return err(`no monitor named "${name}" found under ${dir}`);
  if (matches.length > 1) {
    return err(`"${name}" is ambiguous (${matches.length} matches); pass the guid or a path`);
  }
  return ok(matches[0]!);
}
