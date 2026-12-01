import { expect, test } from "bun:test";
import type { FileChange, UncommittedDetail } from "../git/types";
import { dependencyChanges, isDependencyFile } from "./dependency-files";

test("manifests and lockfiles of the ecosystems Snyk scans are dependency files; code and docs are not", () => {
  for (const path of [
    "package.json",
    "web/package-lock.json",
    "bun.lock",
    "yarn.lock",
    "pnpm-lock.yaml",
    "npm-shrinkwrap.json",
    "api/pom.xml",
    "build.gradle",
    "app/build.gradle.kts",
    "settings.gradle",
    "gradle.lockfile",
    "requirements.txt",
    "requirements-dev.txt",
    "Pipfile.lock",
    "pyproject.toml",
    "poetry.lock",
    "go.mod",
    "go.sum",
    "Gemfile.lock",
    "composer.json",
    "Cargo.lock",
    "Service/Service.csproj",
    "packages.config",
  ])
    expect([path, isDependencyFile(path)]).toEqual([path, true]);
  for (const path of ["src/index.ts", "README.md", "package.json.bak", "docs/pom.xml.md", "tsconfig.json"])
    expect([path, isDependencyFile(path)]).toEqual([path, false]);
});

test("what the working tree changes in dependency files: the same changes say the same, another edit says otherwise", () => {
  const change = (path: string, additions = 1, status: FileChange["status"] = "M"): FileChange => ({
    path,
    additions,
    deletions: 0,
    status,
  });
  const detail = (files: Partial<UncommittedDetail>): UncommittedDetail => ({
    staged: [],
    unstaged: [],
    untracked: [],
    ...files,
  });
  const base = dependencyChanges(detail({ unstaged: [change("package.json"), change("src/app.ts")] }));
  // Code edits leave it as it was: the scan is still of these dependencies.
  expect(dependencyChanges(detail({ unstaged: [change("package.json"), change("src/app.ts", 40)] }))).toBe(base);
  expect(dependencyChanges(detail({ unstaged: [change("package.json")], untracked: [change("notes.md")] }))).toBe(base);
  // Another edit of a manifest, staging it, or a new one changes it.
  expect(dependencyChanges(detail({ unstaged: [change("package.json", 2)] }))).not.toBe(base);
  expect(dependencyChanges(detail({ staged: [change("package.json")] }))).not.toBe(base);
  expect(
    dependencyChanges(detail({ unstaged: [change("package.json")], untracked: [change("api/pom.xml", 1, "A")] })),
  ).not.toBe(base);
  // Committed: nothing left to scan in the working tree.
  expect(dependencyChanges(detail({}))).not.toBe(base);
  expect(dependencyChanges(null)).toBe(dependencyChanges(detail({})));
});
