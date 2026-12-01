import { expect, test } from "bun:test";
import { isDependencyFile } from "./dependency-files";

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
