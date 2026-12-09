import { expect, test } from "bun:test";
import type { ToolCheck } from "../requirements";
import { snykRequirements as requirementsWith, snykProjectFiles, snykToolVersion, wrapperCovers } from "./requirements";

const unchecked = async (): Promise<ToolCheck> => ({ found: false, version: null });
const snykRequirements = (paths: string[]) => requirementsWith(paths, unchecked);

const labels = (paths: string[]) => snykRequirements(paths).map(need => need.label);

test("Snyk lists its CLI and only what this repository's projects need", () => {
  // npm, pnpm and Yarn lockfiles Snyk reads itself: only the override hints ask the registry, through either.
  expect(labels(["package.json", "pnpm-lock.yaml", "src/index.ts"])).toEqual(["Snyk CLI", "pnpm", "npm"]);
  expect(snykRequirements(["package.json", "yarn.lock"]).filter(need => need.oneOf === "override hints")).toHaveLength(
    2,
  );
  expect(labels(["api/pom.xml", "web/build.gradle.kts", "tools/package.json", "tools/bun.lock", "cli/go.mod"])).toEqual(
    ["Snyk CLI", "Java", "Maven", "Gradle", "Bun", "Go", "pnpm", "npm"],
  );
  expect(labels(["README.md"])).toEqual(["Snyk CLI"]);
});

test("projects are found as scans find them: a manifest beside its lockfile, nothing in node_modules", () => {
  // A lockfile in another folder than package.json is no project, and neither is a manifest alone.
  expect(labels(["web/package.json", "fixtures/pnpm-lock.yaml"])).toEqual(["Snyk CLI"]);
  expect(labels(["node_modules/left-pad/package.json", "node_modules/left-pad/package-lock.json"])).toEqual([
    "Snyk CLI",
  ]);
  expect(labels(["node_modules/x/pom.xml", ".git/go.mod"])).toEqual(["Snyk CLI"]);
  // bun.lockb isn't scanned: no Bun for it. Beside npm's or pnpm's lockfile, bun.lock isn't the one scans read.
  expect(labels(["package.json", "bun.lockb"])).toEqual(["Snyk CLI"]);
  expect(labels(["package.json", "package-lock.json", "bun.lock"])).toEqual(["Snyk CLI", "pnpm", "npm"]);
  expect(labels(["package.json", "bun.lock"])).toEqual(["Snyk CLI", "Bun", "pnpm", "npm"]);
  expect(snykProjectFiles(["a/package.json", "a/yarn.lock", "a/package-lock.json"]).npm).toEqual([
    { directory: "a", lockfiles: ["package-lock.json", "yarn.lock"] },
  ]);
});

test("a wrapper covers a build file beside it or in a folder above it, every one of them", () => {
  const tracked = new Set(["mvnw", "api/pom.xml", "libs/core/pom.xml", "docs/example/mvnw", "web/pom.xml"]);
  expect(wrapperCovers(tracked, ["api/pom.xml", "libs/core/pom.xml"], "mvnw")).toBe(true);
  const elsewhere = new Set(["docs/example/mvnw", "api/pom.xml"]);
  expect(wrapperCovers(elsewhere, ["api/pom.xml"], "mvnw")).toBe(false);
  const some = new Set(["a/mvnw", "a/pom.xml", "b/pom.xml"]);
  expect(wrapperCovers(some, ["a/pom.xml", "b/pom.xml"], "mvnw")).toBe(false);
  expect(wrapperCovers(new Set(["mvnw.cmd", "pom.xml"]), ["pom.xml"], "mvnw.cmd")).toBe(true);
});

test("every tooltip follows one pattern: who needs it to do what; without it, what happens, then the fix", () => {
  const all = snykRequirements([
    "package.json",
    "package-lock.json",
    "tools/package.json",
    "tools/bun.lock",
    "pom.xml",
    "build.gradle",
    "go.mod",
  ]);
  expect(all).toHaveLength(8);
  for (const need of all) {
    expect(need.neededFor).toMatch(/^(codepulse|Snyk) uses .+ to (read|scan|suggest) .+\.$/);
    // Under the tool's name: what happens, then the fix.
    expect(need.missing).toMatch(/^Scans .+\. Install .+\.$/);
    // No commands to copy, no abbreviations, no semicolons.
    expect(`${need.neededFor} ${need.missing}`).not.toMatch(/npm install|snyk auth|\bJDK\b|;/);
  }
  const java = snykRequirements(["api/pom.xml", "web/build.gradle.kts"]).find(need => need.id === "java");
  expect(java?.neededFor).toBe("Snyk uses Java to read the dependencies in pom.xml and build.gradle.kts.");
  expect(java?.missing).toBe(
    "Scans skip pom.xml and build.gradle.kts. Install a Java Development Kit or set JAVA_HOME.",
  );
  // pnpm's and npm's each stand alone.
  const pnpm = all.find(need => need.id === "pnpm");
  expect(`${pnpm?.neededFor} ${pnpm?.missing}`).not.toMatch(/\bnpm\b/);
  const npm = all.find(need => need.id === "npm");
  expect(`${npm?.neededFor} ${npm?.missing}`).not.toContain("pnpm");
});

test("a tool's version, from what its --version prints", () => {
  expect(snykToolVersion("snyk", "1.1303.2\n")).toBe("snyk 1.1303.2");
  expect(snykToolVersion("java", 'openjdk version "21.0.5" 2024-10-15\nOpenJDK Runtime Environment')).toBe(
    "java 21.0.5",
  );
  expect(snykToolVersion("java", 'java version "1.8.0_402"')).toBe("java 1.8.0_402");
  expect(
    snykToolVersion("maven", "Apache Maven 3.9.9 (8e8579a9e76f7d015ee5ec7bfcdc97d260186937)\nMaven home: /opt"),
  ).toBe("maven 3.9.9");
  expect(
    snykToolVersion("gradle", "\n------------------------------------------------------------\nGradle 8.10.2\n"),
  ).toBe("gradle 8.10.2");
  expect(snykToolVersion("bun", "1.4.5\n")).toBe("bun 1.4.5");
  expect(snykToolVersion("go", "go version go1.23.1 darwin/arm64")).toBe("go 1.23.1");
  expect(snykToolVersion("npm", "11.4.2")).toBe("npm 11.4.2");
  expect(snykToolVersion("pnpm", "10.12.1")).toBe("pnpm 10.12.1");
  // Nothing that reads as a version: the tool's name alone (it ran).
  expect(snykToolVersion("snyk", "")).toBe("snyk");
});

test("each requirement checks its own tool, through the check it was given", async () => {
  const asked: string[] = [];
  const needs = requirementsWith(["pom.xml"], async tool => {
    asked.push(tool);
    return { found: true, version: tool };
  });
  expect(needs.map(need => need.id)).toEqual(["snyk", "java", "maven"]);
  expect(await needs[2]?.check()).toEqual({ found: true, version: "maven" });
  expect(asked).toEqual(["maven"]);
});
