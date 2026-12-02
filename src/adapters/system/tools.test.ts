import { expect, test } from "bun:test";
import type { ToolId } from "../../core/requirements";
import { checkTool, type ToolCheckDependencies } from "./tools";

/** A machine with these tools on PATH, each printing its version line. */
function machine(onPath: Record<string, string>, env: Record<string, string | undefined> = {}): ToolCheckDependencies {
  return {
    which: name => (name in onPath ? `/usr/bin/${name}` : null),
    run: async command => {
      const name = (command[0] ?? "").split("/").pop() ?? "";
      const out = onPath[name];
      return out === undefined ? { exitCode: 127, stdout: "", stderr: "" } : { exitCode: 0, stdout: out, stderr: "" };
    },
    env,
  };
}
const check = (tool: ToolId, files: string[], deps: ToolCheckDependencies) => checkTool(tool, "/repo", files, deps);

test("a tool on PATH is found with the version it prints; one that isn't, isn't", async () => {
  const deps = machine({ git: "git version 2.52.0", bun: "1.4.5" });
  expect(await check("git", [], deps)).toEqual({ found: true, version: "git 2.52.0" });
  expect(await check("bun", [], deps)).toEqual({ found: true, version: "bun 1.4.5" });
  expect(await check("go", [], deps)).toEqual({ found: false, version: null });
});

test("a committed wrapper counts for Maven and Gradle, as Snyk runs it", async () => {
  const none = machine({});
  expect(await check("maven", ["api/mvnw", "api/pom.xml"], none)).toEqual({ found: true, version: "mvnw" });
  expect(await check("gradle", ["gradlew", "build.gradle.kts"], none)).toEqual({ found: true, version: "gradlew" });
  expect(await check("maven", ["pom.xml"], none)).toEqual({ found: false, version: null });
});

test("Java from PATH, or from JAVA_HOME as Maven and Gradle find it", async () => {
  expect(await check("java", [], machine({ java: 'openjdk version "21.0.5" 2024-10-15' }))).toEqual({
    found: true,
    version: "java 21.0.5",
  });
  const home = machine({}, { JAVA_HOME: "/opt/jdk" });
  home.exists = path => path === "/opt/jdk/bin/java";
  home.run = async () => ({ exitCode: 0, stdout: "", stderr: 'openjdk version "17.0.2"' });
  expect(await check("java", [], home)).toEqual({ found: true, version: "java 17.0.2" });
});

test("pnpm and npm, each on its own, never a .cmd shim (the override hints can't run it)", async () => {
  const both = machine({ pnpm: "10.12.1", npm: "11.4.2" });
  expect(await check("pnpm", [], both)).toEqual({ found: true, version: "pnpm 10.12.1" });
  expect(await check("npm", [], both)).toEqual({ found: true, version: "npm 11.4.2" });
  const shim = machine({ npm: "11.4.2" });
  shim.which = name => (name === "npm" ? "C:\\nodejs\\npm.cmd" : null);
  expect(await check("npm", [], shim)).toEqual({ found: false, version: null });
  expect(await check("pnpm", [], shim)).toEqual({ found: false, version: null });
});
