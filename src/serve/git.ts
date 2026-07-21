import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ok, err, type Result } from "../util/result.js";
import { monitorGitPath } from "../config.js";

/**
 * Validated git access to the monitor repo. Every ref from a client is checked
 * against a strict allowlist and all git calls use execFile with an argument
 * array — never a shell string — so a ref can't inject a command.
 */

const REF_PATTERN = /^[A-Za-z0-9._/-]{1,200}$/;
const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GitDeps {
  runGit?: (args: string[], cwd: string, timeoutMs?: number) => Promise<Result<string, string>>;
  repoPath?: string | undefined;
}

export interface BranchList {
  current: string;
  branches: string[];
  featureBranches: string[];
}

export interface MonitorRef {
  id: string;
  name: string;
}

export interface ResyncResult {
  fetched: boolean;
  pulled: boolean;
  branchCount: number;
  message: string;
}

export function isSafeRef(ref: string): boolean {
  if (!REF_PATTERN.test(ref)) return false;
  if (ref.includes("..")) return false;
  if (ref.startsWith("-") || ref.startsWith("/")) return false;
  return true;
}

function defaultRunGit(args: string[], cwd: string, timeoutMs = 10_000): Promise<Result<string, string>> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: timeoutMs, windowsHide: true }, (error, stdout) => {
      if (error) return resolve(err(error.message));
      resolve(ok(stdout));
    });
  });
}

function repoOrErr(deps: GitDeps): Result<string, string> {
  const repo = deps.repoPath ?? monitorGitPath();
  if (!repo) {
    return err("GENEVA_REPO_PATH is not set; branch and ref features need a monitor repo clone");
  }
  return ok(repo);
}

export async function listBranches(deps: GitDeps = {}): Promise<Result<BranchList, string>> {
  const repo = repoOrErr(deps);
  if (!repo.ok) return repo;
  const runGit = deps.runGit ?? defaultRunGit;

  const currentRes = await runGit(["branch", "--show-current"], repo.value);
  const current = currentRes.ok ? currentRes.value.trim() || "main" : "main";

  const localRes = await runGit(["branch", "--format=%(refname:short)"], repo.value);
  const remoteRes = await runGit(["branch", "-r", "--format=%(refname:short)"], repo.value);

  const local = localRes.ok ? splitLines(localRes.value) : [];
  const remote = remoteRes.ok
    ? splitLines(remoteRes.value)
        .filter((b) => !b.includes("HEAD"))
        .map((b) => b.replace(/^origin\//, ""))
    : [];

  const all = [...new Set([current, ...local, ...remote])].filter(Boolean);
  return ok({
    current,
    branches: all.filter((b) => !b.startsWith("monitor-hub/")),
    featureBranches: all.filter((b) => b.startsWith("monitor-hub/")),
  });
}

const NETWORK_GIT_TIMEOUT_MS = 120_000;

/**
 * Refresh the monitor repo so the UI sees new work: fetch every remote branch
 * and prune deleted ones, then best-effort fast-forward the checked-out branch
 * to its origin counterpart so the on-disk monitor list picks up new monitors.
 * Fast-forward only, never destructive — a dirty tree, detached HEAD, a local-
 * only branch, or divergence is reported as a normal outcome, not a failure.
 * The fetch alone already refreshes the branch list, and each monitor is read
 * at its exact ref on a run regardless of what is checked out.
 */
export async function resyncRepo(deps: GitDeps = {}): Promise<Result<ResyncResult, string>> {
  const repo = repoOrErr(deps);
  if (!repo.ok) return repo;
  const runGit = deps.runGit ?? defaultRunGit;

  const fetched = await runGit(["fetch", "--all", "--prune"], repo.value, NETWORK_GIT_TIMEOUT_MS);
  if (!fetched.ok) return err(`git fetch failed: ${firstLine(fetched.error)}`);

  const advance = await advanceWorkingTree(repo.value, runGit);

  const list = await listBranches(deps);
  const branchCount = list.ok ? list.value.branches.length + list.value.featureBranches.length : 0;

  const message = advance.pulled
    ? `Resynced ${branchCount} branches; ${advance.detail}`
    : `Fetched ${branchCount} branches. ${advance.detail}`;

  return ok({ fetched: true, pulled: advance.pulled, branchCount, message });
}

/**
 * Fast-forward the checked-out branch to origin/<branch> when — and only when —
 * it is safe: a named branch, a clean tree, an existing origin counterpart, and
 * a real fast-forward. Every unsafe case is a normal, non-destructive outcome.
 */
async function advanceWorkingTree(
  repo: string,
  runGit: (args: string[], cwd: string, timeoutMs?: number) => Promise<Result<string, string>>,
): Promise<{ pulled: boolean; detail: string }> {
  const branchRes = await runGit(["branch", "--show-current"], repo);
  const branch = branchRes.ok ? branchRes.value.trim() : "";
  if (!branch) return { pulled: false, detail: "detached HEAD; monitor list left as-is." };

  const dirty = await runGit(["status", "--porcelain"], repo);
  if (dirty.ok && dirty.value.trim().length > 0) {
    return { pulled: false, detail: `working tree has local changes; monitor list left as-is on ${branch}.` };
  }

  const remoteRef = `origin/${branch}`;
  const exists = await runGit(["rev-parse", "--verify", "--quiet", `${remoteRef}^{commit}`], repo);
  if (!exists.ok || exists.value.trim().length === 0) {
    return { pulled: false, detail: `branch ${branch} has no origin counterpart; monitor list reflects it.` };
  }

  const ff = await runGit(["merge", "--ff-only", remoteRef], repo);
  if (!ff.ok) {
    return { pulled: false, detail: `${branch} has diverged from ${remoteRef}; monitor list left as-is.` };
  }
  return { pulled: true, detail: `monitor list up to date on ${branch}.` };
}

/**
 * Resolve a display branch name to a ref `git show` accepts. Branches shown in
 * the UI have the `origin/` prefix stripped, so a remote-only branch must be
 * looked up as `origin/<ref>`. Tries the bare ref (local branch / tag / sha)
 * first, then `origin/<ref>`.
 */
async function resolveRef(
  ref: string,
  repoPath: string,
  runGit: (args: string[], cwd: string) => Promise<Result<string, string>>,
): Promise<Result<string, string>> {
  for (const candidate of [ref, `origin/${ref}`]) {
    const r = await runGit(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], repoPath);
    if (r.ok && r.value.trim().length > 0) return ok(candidate);
  }
  return err(`ref "${ref}" not found locally or on origin`);
}

export async function readMonitorAtRef(
  ref: string,
  guid: string,
  deps: GitDeps = {},
): Promise<Result<Record<string, unknown>, string>> {
  if (!isSafeRef(ref)) return err(`unsafe git ref: ${ref}`);
  if (!GUID_PATTERN.test(guid)) return err(`not a monitor guid: ${guid}`);
  const repo = repoOrErr(deps);
  if (!repo.ok) return repo;
  const runGit = deps.runGit ?? defaultRunGit;

  const resolved = await resolveRef(ref, repo.value, runGit);
  if (!resolved.ok) return err(`monitor ${guid} not found: ${resolved.error}`);

  const res = await runGit(["show", `${resolved.value}:MonitorsV2/${guid}.json`], repo.value);
  if (!res.ok) return err(`monitor ${guid} not found at ${ref}: ${res.error}`);
  return parseMonitorJson(res.value);
}

export async function listMonitorsAtRef(
  ref: string,
  deps: GitDeps = {},
): Promise<Result<MonitorRef[], string>> {
  if (!isSafeRef(ref)) return err(`unsafe git ref: ${ref}`);
  const repo = repoOrErr(deps);
  if (!repo.ok) return repo;
  const runGit = deps.runGit ?? defaultRunGit;

  const resolved = await resolveRef(ref, repo.value, runGit);
  if (!resolved.ok) return err(`cannot list monitors: ${resolved.error}`);

  const listRes = await runGit(["ls-tree", "--name-only", resolved.value, "MonitorsV2/"], repo.value);
  if (!listRes.ok) return err(`cannot list monitors at ${ref}: ${listRes.error}`);

  const monitors: MonitorRef[] = [];
  for (const path of splitLines(listRes.value)) {
    const match = /MonitorsV2\/([0-9a-f-]{36})\.json$/i.exec(path);
    if (!match) continue;
    const guid = match[1]!;
    const read = await readMonitorAtRef(ref, guid, deps);
    if (read.ok) {
      const raw = read.value;
      monitors.push({ id: strOr(raw.id, guid), name: strOr(raw.name, guid) });
    }
  }
  return ok(monitors);
}

/**
 * List monitors by reading MonitorsV2/*.json straight from disk. Fast (no git
 * subprocess per file) and ref-independent — the chosen monitor is still read
 * at its exact ref when a simulation runs. This mirrors how the portal lists.
 */
export async function listMonitorsFromDisk(repoPath: string): Promise<Result<MonitorRef[], string>> {
  const dir = join(repoPath, "MonitorsV2");
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith(".json"));
  } catch (e) {
    return err(`cannot read ${dir}: ${(e as Error).message}`);
  }

  const monitors: MonitorRef[] = [];
  for (const file of files) {
    try {
      const raw = JSON.parse(await readFile(join(dir, file), "utf8")) as Record<string, unknown>;
      const guid = file.replace(/\.json$/i, "");
      monitors.push({ id: strOr(raw.id, guid), name: strOr(raw.name, guid) });
    } catch {
      // skip unreadable/non-JSON files
    }
  }
  return ok(monitors);
}

function parseMonitorJson(text: string): Result<Record<string, unknown>, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return err(`invalid monitor JSON: ${(e as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null) {
    return err("monitor JSON must be an object");
  }
  return ok(parsed as Record<string, unknown>);
}

function splitLines(s: string): string[] {
  return s.split("\n").map((l) => l.trim()).filter(Boolean);
}

function firstLine(s: string): string {
  return s.split("\n")[0]?.trim() ?? s;
}

function strOr(v: unknown, fallback: string): string {
  return typeof v === "string" && v.length > 0 ? v : fallback;
}
