import { expect, test } from "bun:test";
import { snykProjectFiles, snykRequirements, wrapperCovers } from "./requirements";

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
  // bun.lockb isn't scanned: no Bun for it.
  expect(labels(["package.json", "bun.lockb"])).toEqual(["Snyk CLI"]);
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
  const all = snykRequirements(["package.json", "package-lock.json", "bun.lock", "pom.xml", "build.gradle", "go.mod"]);
  expect(all).toHaveLength(8);
  for (const need of all) {
    expect(need.neededFor).toMatch(/^(codepulse|Snyk) needs .+ to (read|resolve|scan|look up) .+\.$/);
    expect(need.missing).toMatch(/^Without (the )?\S+( CLI)?, .+\. Install .+\.$/);
    // No commands to copy, no abbreviations, no semicolons.
    expect(`${need.neededFor} ${need.missing}`).not.toMatch(/npm install|snyk auth|\bJDK\b|;/);
  }
  const java = snykRequirements(["api/pom.xml", "web/build.gradle.kts"]).find(need => need.tool === "java");
  expect(java?.neededFor).toBe("Snyk needs Java to resolve pom.xml and build.gradle.kts.");
  expect(java?.missing).toBe(
    "Without Java, scans skip pom.xml and build.gradle.kts. Install a Java Development Kit or set JAVA_HOME.",
  );
  // pnpm's and npm's each stand alone.
  const pnpm = all.find(need => need.tool === "pnpm");
  expect(`${pnpm?.neededFor} ${pnpm?.missing}`).not.toMatch(/\bnpm\b/);
  const npm = all.find(need => need.tool === "npm");
  expect(`${npm?.neededFor} ${npm?.missing}`).not.toContain("pnpm");
});
