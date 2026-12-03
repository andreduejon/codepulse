import { expect, test } from "bun:test";
import type { ToolId } from "../../core/requirements";
import { checkTool, type ToolCheckDependencies } from "./tools";

/** A machine with these tools on PATH, each printing its version line; where each version command ran. */
function machine(
  onPath: Record<string, string>,
  env: Record<string, string | undefined> = {},
): ToolCheckDependencies & { ran: { command: string[]; cwd: string }[] } {
  const ran: { command: string[]; cwd: string }[] = [];
  return {
    ran,
    which: name => (name in onPath ? `/usr/bin/${name}` : null),
    run: async (command, cwd) => {
      ran.push({ command, cwd });
      const name = (command[0] ?? "").split("/").pop() ?? "";
      const out = onPath[name];
      return out === undefined ? { exitCode: 127, stdout: "", stderr: "" } : { exitCode: 0, stdout: out, stderr: "" };
    },
    env,
    platform: "linux",
    cwd: "/tmp",
  };
}
const check = (tool: ToolId, files: string[], deps: ToolCheckDependencies) => checkTool(tool, files, deps);

test("a tool on PATH is found with the version it prints; one that isn't, isn't", async () => {
  const deps = machine({ bun: "1.4.5" });
  expect(await check("bun", [], deps)).toEqual({ found: true, version: "bun 1.4.5" });
  expect(await check("go", [], deps)).toEqual({ found: false, version: null });
});

test("a version command runs outside the repository: its own settings (.mvn/jvm.config) never apply", async () => {
  const deps = machine({ mvn: "Apache Maven 3.9.9" });
  await check("maven", ["pom.xml", ".mvn/jvm.config"], deps);
  expect(deps.ran).toEqual([{ command: ["/usr/bin/mvn", "--version"], cwd: "/tmp" }]);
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

test("pnpm and npm, each on its own, started by name as the override hints start them (a Windows shim too)", async () => {
  const both = machine({ pnpm: "10.12.1", npm: "11.4.2" });
  expect(await check("pnpm", [], both)).toEqual({ found: true, version: "pnpm 10.12.1" });
  expect(await check("npm", [], both)).toEqual({ found: true, version: "npm 11.4.2" });
  const shim = machine({ npm: "11.4.2" });
  shim.which = name => (name === "npm" ? "C:\\nodejs\\npm.cmd" : null);
  expect(await check("npm", [], shim)).toEqual({ found: true, version: "npm 11.4.2" });
  expect(shim.ran[0]?.command).toEqual(["npm", "--version"]);
  expect(await check("pnpm", [], shim)).toEqual({ found: false, version: null });
});
