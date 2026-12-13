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
    // Where the versions themselves live, outside the manifests that use them.
    "gradle.properties",
    "gradle/libs.versions.toml",
    "Directory.Packages.props",
    "Directory.Build.props",
    "pnpm-workspace.yaml",
    ".mvn/maven.config",
    // npm's settings decide what a project resolves to.
    ".npmrc",
    "web/.npmrc",
    // Snyk's own policy: what it ignores changes what a scan reports.
    ".snyk",
    "web/.snyk",
  ])
    expect([path, isDependencyFile(path)]).toEqual([path, true]);
  for (const path of [
    "src/index.ts",
    "README.md",
    "package.json.bak",
    "docs/pom.xml.md",
    "tsconfig.json",
    "app.properties",
  ])
    expect([path, isDependencyFile(path)]).toEqual([path, false]);
});
