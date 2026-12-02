import { expect, test } from "bun:test";
import { GIT_REQUIREMENT, snykRequirements, toolVersion } from "./requirements";

test("Snyk lists every tool it can need; this repository needs its CLI and only what its projects need", () => {
  const needed = (paths: string[]) =>
    snykRequirements(paths)
      .filter(need => need.needed)
      .map(need => `${need.label}: ${need.forWhat}`);
  // npm, pnpm and Yarn lockfiles Snyk reads itself: only the override hints ask the registry.
  expect(needed(["package.json", "pnpm-lock.yaml", "src/index.ts"])).toEqual([
    "Snyk CLI: Snyk",
    "npm or pnpm: Snyk: override hints",
  ]);
  expect(needed(["api/pom.xml", "web/build.gradle.kts", "tools/bun.lock", "cli/go.mod"])).toEqual([
    "Snyk CLI: Snyk",
    "Java: Snyk: pom.xml, build.gradle.kts",
    "Maven: Snyk: pom.xml",
    "Gradle: Snyk: build.gradle.kts",
    "Bun: Snyk: bun.lock",
    "Go: Snyk: go.mod",
  ]);
  // Always the same rows, in the same order: what isn't needed here too (muted in the menu), named generally.
  const all = snykRequirements(["README.md"]);
  expect(all.map(need => need.label)).toEqual(["Snyk CLI", "Java", "Maven", "Gradle", "Bun", "Go", "npm or pnpm"]);
  expect(all.filter(need => need.needed).map(need => need.label)).toEqual(["Snyk CLI"]);
  expect(all.find(need => need.label === "Gradle")?.forWhat).toBe("Snyk: build.gradle");
});

test("a missing tool says what happens without it and how to fix it, for its tooltip", () => {
  const java = snykRequirements(["pom.xml"]).find(need => need.tool === "java");
  expect(java?.missing).toBe(
    "Without Java Snyk can't resolve pom.xml: scans skip that project and say so. Install a JDK, or set JAVA_HOME.",
  );
  expect(snykRequirements(["pom.xml"]).find(need => need.tool === "maven")?.missing).toContain("mvnw");
  expect(GIT_REQUIREMENT).toMatchObject({ label: "Git", needed: true, forWhat: "" });
});

test("a tool's version, from what its --version prints", () => {
  expect(toolVersion("git", "git version 2.52.0\n")).toBe("git 2.52.0");
  expect(toolVersion("git", "git version 2.39.5 (Apple Git-154)")).toBe("git 2.39.5");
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
