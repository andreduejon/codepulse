import { expect, test } from "bun:test";
import { GIT_REQUIREMENT, snykRequirements, toolVersion } from "./requirements";

test("Snyk needs its CLI, and only the tools its projects here need: Java with Maven or Gradle, Bun, Go, npm or pnpm", () => {
  const tools = (paths: string[]) => snykRequirements(paths).map(need => `${need.label} ${need.forFiles}`.trim());
  // npm, pnpm and Yarn lockfiles Snyk reads itself: only the override hints ask the registry.
  expect(tools(["package.json", "pnpm-lock.yaml", "src/index.ts"])).toEqual([
    "Snyk CLI",
    "npm or pnpm for override hints",
  ]);
  expect(
    tools(["api/pom.xml", "web/build.gradle.kts", "web/settings.gradle.kts", "tools/bun.lock", "cli/go.mod"]),
  ).toEqual([
    "Snyk CLI",
    "Java for pom.xml, build.gradle.kts",
    "Maven for pom.xml",
    "Gradle for build.gradle.kts",
    "Bun for bun.lock",
    "Go for go.mod",
  ]);
  // A repository without anything Snyk scans needs only the CLI.
  expect(tools(["README.md"])).toEqual(["Snyk CLI"]);
});

test("a missing tool says what happens without it and how to fix it, for its tooltip", () => {
  const [java, maven] = snykRequirements(["pom.xml"]).slice(1);
  expect(java?.missing).toBe(
    "Without Java Snyk can't resolve pom.xml: scans skip that project and say so. Install a JDK, or set JAVA_HOME.",
  );
  expect(maven?.missing).toContain("mvnw");
  expect(GIT_REQUIREMENT.label).toBe("Git");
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
