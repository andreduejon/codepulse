import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { waitFor } from "../../testing/wait";
import { batchCommand } from "./launch";
import { runVersionCommand } from "./version-command";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(path => removeFolder(path)));
});
async function root(): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), "codepulse-version-")));
  roots.push(path);
  return path;
}

test("a version command runs in a folder of its own, where Maven and Go read no project's settings, removed after", async () => {
  const at = await root();
  const result = await runVersionCommand(
    [
      process.execPath,
      "-e",
      "console.log(JSON.stringify({ cwd: process.cwd(), maven: process.env.MAVEN_BASEDIR, go: process.env.GOTOOLCHAIN }))",
    ],
    { root: at },
  );
  expect(result.exitCode).toBe(0);
  const seen = JSON.parse(result.stdout) as { cwd: string; maven: string; go: string };
  expect(seen.cwd).toStartWith(join(at, "check-"));
  // Maven's search for .mvn stops at the folder; Go starts no toolchain a go.mod above it names.
  expect(seen.maven).toBe(seen.cwd);
  expect(seen.go).toBe("local");
  expect(await readdir(at)).toEqual([]);
});

test("a version command that fails says how it ended; one that can't start throws, and its folder is removed", async () => {
  const at = await root();
  expect((await runVersionCommand([process.execPath, "-e", "process.exit(3)"], { root: at })).exitCode).toBe(3);
  await expect(runVersionCommand([join(at, "missing-tool"), "--version"], { root: at })).rejects.toThrow();
  expect(await readdir(at)).toEqual([]);
});

/** Whether a process still runs. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("a version command out of time is stopped with what it started, also what holds none of its output", async () => {
  const at = await root();
  // A launcher that starts its tool apart from its own output, then waits for it.
  const launcher = [
    `const tool = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "ignore", "ignore"] });`,
    "console.log(tool.pid);",
    "setInterval(() => {}, 1000);",
  ].join("\n");
  const result = await runVersionCommand([process.execPath, "-e", launcher], { root: at, timeoutMs: 1_000 });
  expect(result.exitCode).not.toBe(0);
  const tool = Number(result.stdout.trim());
  expect(tool).toBeGreaterThan(0);
  await waitFor(() => !running(tool));
});

test("a version command out of time is stopped even where stopping its tree fails (no taskkill)", async () => {
  const at = await root();
  // Off Windows, taskkill.exe isn't there: stopping the tree fails as a taskkill that fails does.
  const result = await runVersionCommand([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
    root: at,
    platform: "win32",
    timeoutMs: 500,
  });
  expect(result.exitCode).not.toBe(0);
  expect(await readdir(at)).toEqual([]);
});

test("on Windows a .cmd or .bat launcher runs through cmd.exe with its path and fixed arguments only", async () => {
  expect(batchCommand("C:\\Program Files\\Maven\\bin\\mvn.cmd", ["--version"])).toEqual([
    "cmd.exe",
    "/d",
    "/s",
    "/c",
    '""C:\\Program Files\\Maven\\bin\\mvn.cmd" --version"',
  ]);
  // What cmd.exe would read into, never handed to it.
  expect(() => batchCommand("C:\\%PATH%\\mvn.cmd", ["--version"])).toThrow("safely");
  expect(() => batchCommand("C:\\maven\\mvn.cmd", ["--version & calc"])).toThrow("safely");
  const at = await root();
  const spawn = spyOn(Bun, "spawn").mockImplementation((() => ({
    stdout: new Response("Apache Maven 3.9.9\n").body,
    stderr: new Response("").body,
    exited: Promise.resolve(0),
  })) as unknown as typeof Bun.spawn);
  try {
    await runVersionCommand(["C:\\maven\\bin\\mvn.cmd", "--version"], {
      root: at,
      platform: "win32",
      env: { ComSpec: "C:\\Windows\\System32\\cmd.exe" },
    });
    const [command, options] = spawn.mock.calls[0] ?? [];
    expect(command).toEqual([
      "C:\\Windows\\System32\\cmd.exe",
      "/d",
      "/s",
      "/c",
      '""C:\\maven\\bin\\mvn.cmd" --version"',
    ]);
    expect(options).toMatchObject({ windowsVerbatimArguments: true });
  } finally {
    spawn.mockRestore();
  }
});

// A launcher that prints its version and ends, leaving a child that holds its output: the version is its answer, at once,
// and the child is stopped.
test.skipIf(process.platform === "win32")(
  "a tool that ended answers with what it printed, though a process it started still holds its output",
  async () => {
    const at = await root();
    const started = performance.now();
    const result = await runVersionCommand(["/bin/sh", "-c", "echo 'tool 1.2.3'; sleep 30 & exit 0"], { root: at });
    expect(result).toMatchObject({ exitCode: 0, stdout: "tool 1.2.3\n" });
    // Its moment, not the 10 s time limit (nor the child's 30 s): a loaded runner stretches the moment.
    expect(performance.now() - started).toBeLessThan(9_000);
    expect(await readdir(at)).toEqual([]);
  },
);

// Bun on a real Windows: a .cmd launcher, as Maven's and Gradle's are, runs and prints its version.
test.skipIf(process.platform !== "win32")("on Windows a real .cmd launcher runs", async () => {
  const at = await root();
  const launcher = join(at, "Program Files", "mvn.cmd");
  await Bun.write(launcher, "@echo off\r\necho Apache Maven 3.9.9 %1\r\n");
  const result = await runVersionCommand([launcher, "--version"], { root: at });
  expect(result.exitCode).toBe(0);
  expect(result.stdout.trim()).toBe("Apache Maven 3.9.9 --version");
});
