/**
 * Repo path resolution. FRIDAY needs one monitor repo clone that has both the
 * git history (branches) and the MonitorsV2/*.json files. Set GENEVA_REPO_PATH
 * to that clone and everything works.
 *
 * GENEVA_GIT_REPO_PATH is an optional override for the rare case where the git
 * clone lives in a different folder than the JSON files (e.g. a separate cache).
 * When unset it falls back to GENEVA_REPO_PATH — so a single variable suffices.
 */

/** Folder that holds MonitorsV2/*.json (the monitor list). */
export function monitorListPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.GENEVA_REPO_PATH ?? env.GENEVA_GIT_REPO_PATH;
}

/** Git clone used for branches and reading a monitor at a ref. */
export function monitorGitPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.GENEVA_GIT_REPO_PATH ?? env.GENEVA_REPO_PATH;
}
