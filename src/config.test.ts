import { describe, it, expect } from "vitest";
import { monitorListPath, monitorGitPath } from "./config.js";

describe("repo path resolution", () => {
  it("a single GENEVA_REPO_PATH satisfies both list and git", () => {
    const env = { GENEVA_REPO_PATH: "/repo" } as NodeJS.ProcessEnv;
    expect(monitorListPath(env)).toBe("/repo");
    expect(monitorGitPath(env)).toBe("/repo");
  });

  it("GENEVA_GIT_REPO_PATH overrides only the git path", () => {
    const env = { GENEVA_REPO_PATH: "/list", GENEVA_GIT_REPO_PATH: "/git" } as NodeJS.ProcessEnv;
    expect(monitorListPath(env)).toBe("/list");
    expect(monitorGitPath(env)).toBe("/git");
  });

  it("GENEVA_GIT_REPO_PATH alone also satisfies the list path", () => {
    const env = { GENEVA_GIT_REPO_PATH: "/git" } as NodeJS.ProcessEnv;
    expect(monitorListPath(env)).toBe("/git");
    expect(monitorGitPath(env)).toBe("/git");
  });

  it("returns undefined when neither is set", () => {
    const env = {} as NodeJS.ProcessEnv;
    expect(monitorListPath(env)).toBeUndefined();
    expect(monitorGitPath(env)).toBeUndefined();
  });
});
