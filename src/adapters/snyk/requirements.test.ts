import { expect, test } from "bun:test";
import type { SnykTool } from "../../core/snyk/requirements";
import { checkSnykTool, type SnykToolDependencies } from "./requirements";

/** A machine with these tools on PATH, each printing its version line; each version command it ran. */
function machine(
  onPath: Record<string, string>,
  env: Record<string, string | undefined> = {},
): SnykToolDependencies & { ran: string[][] } {
  const ran: string[][] = [];
  return {
    ran,
    which: name => (name in onPath ? `/usr/bin/${name}` : null),
    run: async command => {
      ran.push(command);
      const name = (command[0] ?? "").split("/").pop() ?? "";
      const out = onPath[name];
      return out === undefined ? { exitCode: 127, stdout: "", stderr: "" } : { exitCode: 0, stdout: out, stderr: "" };
    },
    env,
    platform: "linux",
  };
}
const check = (tool: SnykTool, files: string[], deps: SnykToolDependencies) => checkSnykTool(tool, files, deps);

test("a tool on PATH is found with the version it prints; one that isn't, isn't", async () => {
  const deps = machine({ bun: "1.4.5" });
  expect(await check("bun", [], deps)).toEqual({ found: true, version: "bun 1.4.5" });
  expect(await check("go", [], deps)).toEqual({ found: false, version: null });
});

test("looked up only (the guided setup's), a tool is found where it is, nothing run: a wrapper, JAVA_HOME's Java", async () => {
  const deps = { ...machine({ bun: "1.4.5", mvn: "Apache Maven 3.9.9" }, { JAVA_HOME: "/jdk" }), runs: false };
  deps.exists = path => path === "/jdk/bin/java";
  expect(await check("bun", [], deps)).toEqual({ found: true, version: null });
  expect(await check("go", [], deps)).toEqual({ found: false, version: null });
  expect(await check("maven", ["pom.xml", "mvnw"], deps)).toEqual({ found: true, version: "mvnw" });
  expect(await check("java", ["pom.xml"], deps)).toEqual({ found: true, version: null });
  expect(deps.ran).toEqual([]);
});

test("a tool that is on PATH but whose version command fails, or doesn't start, doesn't run", async () => {
  // The macOS java stub without a Java: on PATH, and exits 1.
  const stub = machine({ java: "" });
  stub.run = async () => ({
    exitCode: 1,
    stdout: "",
    stderr: "The operation couldn't be completed. Unable to locate a Java Runtime.",
  });
  expect(await check("java", [], stub)).toEqual({ found: false, version: null, broken: true });
  const dead = machine({ go: "" });
  dead.run = async () => {
    throw new Error("spawn failed");
  };
  expect(await check("go", [], dead)).toEqual({ found: false, version: null, broken: true });
});

test("a committed wrapper counts for Maven and Gradle when it covers every project, as Snyk runs it then", async () => {
  const none = machine({});
  expect(await check("maven", ["api/mvnw", "api/pom.xml"], none)).toEqual({ found: true, version: "mvnw" });
  expect(await check("gradle", ["gradlew", "build.gradle.kts"], none)).toEqual({ found: true, version: "gradlew" });
  expect(await check("maven", ["pom.xml"], none)).toEqual({ found: false, version: null });
  // One elsewhere, or beside only some of them: Maven is still needed.
  expect(await check("maven", ["docs/example/mvnw", "api/pom.xml"], none)).toEqual({ found: false, version: null });
  expect(await check("maven", ["a/mvnw", "a/pom.xml", "b/pom.xml"], none)).toEqual({ found: false, version: null });
  // Windows runs mvnw.cmd and gradlew.bat.
  const windows = { ...none, platform: "win32" as const };
  expect(await check("maven", ["mvnw.cmd", "pom.xml"], windows)).toEqual({ found: true, version: "mvnw.cmd" });
  expect(await check("maven", ["mvnw", "pom.xml"], windows)).toEqual({ found: false, version: null });
  expect(await check("gradle", ["gradlew.bat", "build.gradle"], windows)).toEqual({
    found: true,
    version: "gradlew.bat",
  });
});

test("Java as Maven and Gradle find it: JAVA_HOME when set (one without a Java doesn't run), else PATH", async () => {
  expect(await check("java", [], machine({ java: 'openjdk version "21.0.5" 2024-10-15' }))).toEqual({
    found: true,
    version: "java 21.0.5",
  });
  const home = machine({}, { JAVA_HOME: "/opt/jdk" });
  home.exists = path => path === "/opt/jdk/bin/java";
  home.run = async () => ({ exitCode: 0, stdout: "", stderr: 'openjdk version "17.0.2"' });
  expect(await check("java", [], home)).toEqual({ found: true, version: "java 17.0.2" });
  // Java 8 on PATH, 17 in JAVA_HOME: the builds use 17.
  const both = machine({ java: 'openjdk version "1.8.0_402"' }, { JAVA_HOME: "/opt/jdk17" });
  both.exists = path => path === "/opt/jdk17/bin/java";
  expect(await check("java", [], both)).toMatchObject({ found: true });
  expect(both.ran[0]).toEqual(["/opt/jdk17/bin/java", "-version"]);
  // On Windows, its java.exe with Windows separators, whatever machine checks it.
  const windows = machine({}, { JAVA_HOME: "C:\\jdk17" });
  windows.platform = "win32";
  windows.exists = path => path === "C:\\jdk17\\bin\\java.exe";
  const asked: string[][] = [];
  windows.run = async command => {
    asked.push(command);
    return { exitCode: 0, stdout: "", stderr: 'openjdk version "17.0.2"' };
  };
  expect(await check("java", [], windows)).toEqual({ found: true, version: "java 17.0.2" });
  expect(asked[0]).toEqual(["C:\\jdk17\\bin\\java.exe", "-version"]);
  // JAVA_HOME set to a Java since removed: Maven and Gradle refuse it, not falling back to PATH. So doesn't the row.
  const gone = machine({ java: 'openjdk version "21.0.5"' }, { JAVA_HOME: "/opt/removed-jdk" });
  gone.exists = () => false;
  expect(await check("java", [], gone)).toEqual({ found: false, version: null, broken: true });
  expect(gone.ran).toEqual([]);
});

test("pnpm and npm, each on its own, started by name as the override hints start them (a Windows shim too)", async () => {
  const both = machine({ pnpm: "10.12.1", npm: "11.4.2" });
  expect(await check("pnpm", [], both)).toEqual({ found: true, version: "pnpm 10.12.1" });
  expect(await check("npm", [], both)).toEqual({ found: true, version: "npm 11.4.2" });
  const shim = machine({ npm: "11.4.2" });
  shim.which = name => (name === "npm" ? "C:\\nodejs\\npm.cmd" : null);
  expect(await check("npm", [], shim)).toEqual({ found: true, version: "npm 11.4.2" });
  expect(shim.ran[0]).toEqual(["npm", "--version"]);
  expect(await check("pnpm", [], shim)).toEqual({ found: false, version: null });
});
