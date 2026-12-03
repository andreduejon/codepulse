import { expect, test } from "bun:test";
import { gitProblem, snykRequirements, toolVersion } from "./requirements";

test("Snyk lists its CLI and only what this repository's projects need", () => {
  const labels = (paths: string[]) => snykRequirements(paths).map(need => need.label);
  // npm, pnpm and Yarn lockfiles Snyk reads itself: only the override hints ask the registry, through either.
  expect(labels(["package.json", "pnpm-lock.yaml", "src/index.ts"])).toEqual(["Snyk CLI", "pnpm", "npm"]);
  expect(snykRequirements(["package.json", "yarn.lock"]).filter(need => need.oneOf === "override hints")).toHaveLength(
    2,
  );
  expect(labels(["api/pom.xml", "web/build.gradle.kts", "tools/bun.lock", "cli/go.mod"])).toEqual([
    "Snyk CLI",
    "Java",
    "Maven",
    "Gradle",
    "Bun",
    "Go",
  ]);
  expect(labels(["README.md"])).toEqual(["Snyk CLI"]);
});

test("every tooltip follows one pattern: who needs it to do what; without it, what happens, then the fix", () => {
  const all = snykRequirements(["package.json", "package-lock.json", "pom.xml", "build.gradle", "bun.lock", "go.mod"]);
  for (const need of all) {
    expect(need.neededFor).toMatch(/^(codepulse|Snyk) needs .+ to (read|resolve|scan|look up) .+\.$/);
    expect(need.missing).toMatch(/^Without (the )?\S+( CLI)?, .+\. Install .+\.$/);
    // No commands to copy, and pnpm's and npm's each stand alone.
    expect(need.missing).not.toContain("npm install");
  }
  const java = snykRequirements(["api/pom.xml", "web/build.gradle.kts"]).find(need => need.tool === "java");
  expect(java?.neededFor).toBe("Snyk needs Java to resolve pom.xml and build.gradle.kts.");
  expect(java?.missing).toBe("Without Java, scans skip pom.xml and build.gradle.kts. Install a JDK or set JAVA_HOME.");
  const pnpm = all.find(need => need.tool === "pnpm");
  expect(`${pnpm?.neededFor} ${pnpm?.missing}`).not.toMatch(/\bnpm\b/);
  const npm = all.find(need => need.tool === "npm");
  expect(`${npm?.neededFor} ${npm?.missing}`).not.toContain("pnpm");
});

test("a tool's version, from what its --version prints", () => {
  expect(toolVersion("snyk", "1.1303.2\n")).toBe("snyk 1.1303.2");
  expect(toolVersion("java", 'openjdk version "21.0.5" 2024-10-15\nOpenJDK Runtime Environment')).toBe("java 21.0.5");
  expect(toolVersion("java", 'java version "1.8.0_402"')).toBe("java 1.8.0_402");
  expect(toolVersion("maven", "Apache Maven 3.9.9 (8e8579a9e76f7d015ee5ec7bfcdc97d260186937)\nMaven home: /opt")).toBe(
    "maven 3.9.9",
  );
  expect(toolVersion("gradle", "\n------------------------------------------------------------\nGradle 8.10.2\n")).toBe(
    "gradle 8.10.2",
  );
  expect(toolVersion("bun", "1.4.5\n")).toBe("bun 1.4.5");
  expect(toolVersion("go", "go version go1.23.1 darwin/arm64")).toBe("go 1.23.1");
  expect(toolVersion("npm", "11.4.2")).toBe("npm 11.4.2");
  expect(toolVersion("pnpm", "10.12.1")).toBe("pnpm 10.12.1");
  // Nothing that reads as a version: the tool's name alone (it ran).
  expect(toolVersion("snyk", "")).toBe("snyk");
});

test("codepulse starts with Git 2.13 or newer: without Git, or with an older one, it says which and stops", () => {
  expect(gitProblem(null)).toBe("Git is not installed or not on PATH.");
  // RHEL 7's Git: its branch list can't read the upstream codepulse asks for.
  expect(gitProblem("git version 1.8.3.1\n")).toBe("codepulse needs Git 2.13 or newer.\nThis machine has Git 1.8.3.");
  expect(gitProblem("git version 2.11.3")).toBe("codepulse needs Git 2.13 or newer.\nThis machine has Git 2.11.3.");
  for (const fine of ["git version 2.13.7", "git version 2.39.5 (Apple Git-154)", "git version 2.47.1.windows.2"])
    expect(gitProblem(fine)).toBeNull();
  expect(gitProblem("git version 3.0.0")).toBeNull();
  // A version it can't read: let Git try.
  expect(gitProblem("something else")).toBeNull();
});
