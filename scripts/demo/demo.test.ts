/**
 * The demo end to end: `bun run demo --play` on every OS the CI runs. It plays, prints the same screens every run,
 * and leaves nothing behind outside its own folder (which it removes).
 *
 * Each play is a process of its own with its own folders, so the tests run at once (`test.concurrent`), at most three
 * (`--max-concurrency` in the test script). Not on Windows: a process starts slowly there, and three apps beside the
 * other test workers starved a 4-core runner until a play's wait ran out.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { removeFolder } from "../../src/testing/remove-folder";
import { waitFor } from "../../src/testing/wait";
import { END_TO_END_PLAY, keptScreens, playOnce, screenDifferences, withoutDemoFolder } from "./golden";
import { parseDemoOptions } from "./options";
import { buildWorld, installFakeCli } from "./world";

/** The plays at once, except on Windows (see above). */
const atOnce = process.platform === "win32" ? test : test.concurrent;

const repoRoot = join(import.meta.dir, "..", "..");
const sandbox = mkdtempSync(join(tmpdir(), "codepulse-demo-test-"));
afterAll(() => removeFolder(sandbox));

/** A home and temp folder of the sandbox's own, standing in for the user's. */
function userEnv(name: string) {
  const home = join(sandbox, name, "home");
  const temp = join(sandbox, name, "tmp");
  mkdirSync(home, { recursive: true });
  mkdirSync(temp, { recursive: true });
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    // Bun's own cache would land in the stand-in home; it is not the demo's to clean up.
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
  });
  return { home, temp, env };
}

function spawnDemo(args: string[], env: Record<string, string>) {
  return Bun.spawn([process.execPath, join("scripts", "demo", "run.ts"), ...args], {
    cwd: repoRoot,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
}

/** A play that failed says which step and why, with its screen: the test shows that, not only the exit code. */
function played(result: { stdout: string; stderr: string; code: number }): void {
  if (result.code === 0) return;
  const failed = result.stdout.indexOf("=== failed");
  throw new Error(`The play failed:\n${failed >= 0 ? result.stdout.slice(failed) : result.stdout}\n${result.stderr}`);
}

async function demo(args: string[], env: Record<string, string>) {
  const child = spawnDemo(args, env);
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

/** Every file and folder under `root`, relative to it. */
function contents(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true }).map(entry =>
    relative(root, join(entry.parentPath, entry.name)),
  );
}

describe("bun run demo --play", () => {
  atOnce(
    "plays the steps, prints the screens kept for it (the same every run, on every OS), and writes nothing outside its folder",
    async () => {
      const user = userEnv("same");
      // Once: the kept screens (`bun run demo:golden --update` writes them) are what a second run would compare with.
      // No fake server delay: the screens are the same, the play only waits less.
      const first = await demo(["--size", "160x45", "--latency", "0", "--play", END_TO_END_PLAY], user.env);
      played(first);
      expect(first.stderr).not.toContain("error");
      const shots = first.stdout.match(/^=== shot \d+: \w+ \(160x45\) ===$/gm);
      expect(shots).toEqual([
        "=== shot 1: actions (160x45) ===",
        "=== shot 2: jenkins (160x45) ===",
        "=== shot 3: openshift (160x45) ===",
        "=== shot 4: log (160x45) ===",
      ]);
      // The shop-dev rollout fails once the world moves on: a watch event, no reload.
      const openshift = first.stdout.slice(first.stdout.indexOf("=== shot 3"), first.stdout.indexOf("=== shot 4"));
      expect(openshift).toMatch(/shop-api-7d9f8-pull9\s+✗/);
      expect(first.stdout.slice(first.stdout.indexOf("=== shot 4"))).toMatch(/RequestLog/);
      expect(screenDifferences(keptScreens("end-to-end"), withoutDemoFolder(first.stdout))).toEqual([]);

      expect(contents(user.home)).toEqual([]);
      expect(contents(user.temp)).toEqual([]);
    },
    { timeout: 120_000 },
  );

  atOnce(
    "a step that fails says which and why, prints the screen, and exits with 1",
    async () => {
      const user = userEnv("fail");
      const result = await demo(["--github", "off", "--play", "wait:Jenkins absent:Jenkins shot"], user.env);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(
        /^=== failed at step 2 \(absent:Jenkins\): "Jenkins" is on screen \(160x45\) ===$/m,
      );
      expect(result.stdout).not.toContain("=== shot");
      expect(result.stdout).toContain("Graph");
      expect(contents(user.temp)).toEqual([]);
    },
    { timeout: 120_000 },
  );

  atOnce(
    "a golden play past its time limit is stopped, and says so",
    async () => {
      // Stopped wherever it is by then: a play starts in 15 to 30 s on a loaded Windows runner.
      const result = await playOnce({ args: ["--play", "shot sleep:600000 shot"] }, undefined, 5_000);
      expect(result.code).toBe(124);
      expect(result.stdout).not.toContain("=== shot 2");
      expect(result.stderr).toContain("The play took more than 5 s and was stopped.");
    },
    { timeout: 120_000 },
  );

  // Windows has no signals to handle: killing the launcher ends it at once, with nothing left to clean up after it.
  const signalTest = process.platform === "win32" ? test.skip : test.concurrent;

  signalTest(
    "a signal while the world is built still removes the folder, and the demo exits as stopped",
    async () => {
      const user = userEnv("signal-build");
      const child = spawnDemo(["--play", "shot"], user.env);
      // Stop it as soon as its folder exists: in the middle of building the repositories. A new process starts Bun and
      // reads the app first: on a loaded macOS Intel runner that took over the default 5 s.
      await waitFor(() => contents(user.temp).length > 0, { timeoutMs: 60_000, what: "the demo's folder" });
      expect(contents(user.temp).length).toBeGreaterThan(0);
      child.kill("SIGTERM");
      expect(await child.exited).toBe(143);
      expect(contents(user.temp)).toEqual([]);
    },
    { timeout: 120_000 },
  );

  signalTest(
    "a signal stops a play at once, also in the middle of a sleep, and the folder goes",
    async () => {
      const user = userEnv("signal-sleep");
      const child = spawnDemo(["--play", "shot sleep:60000 shot"], user.env);
      const reader = child.stdout.getReader();
      let output = "";
      while (!output.includes("=== shot 1")) {
        const { value, done } = await reader.read();
        if (done) break;
        output += new TextDecoder().decode(value);
      }
      reader.releaseLock();
      const stoppedAt = performance.now();
      child.kill("SIGTERM");
      expect(await child.exited).toBe(143);
      expect(performance.now() - stoppedAt).toBeLessThan(10_000);
      expect(contents(user.temp)).toEqual([]);
    },
    { timeout: 120_000 },
  );

  atOnce("a wrong option or step stops before anything is built", async () => {
    const user = userEnv("wrong");
    const result = await demo(["--play", "details"], user.env);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Unknown step details. To type text, write type:details.");
    expect(contents(user.temp)).toEqual([]);
  });
});

atOnce(
  "on the dashboard, a running build shows as running, and after r it shows as it ended, in its colors",
  async () => {
    const user = userEnv("dashboard-refresh");
    const result = await demo(
      [
        "--colors",
        "--size",
        "130x30",
        "--latency",
        "0",
        "--play",
        'wait:"86 commits" click:Dashboard wait:"CI #814 running" advance r wait:"CI #814 passed" absent:"CI #814 running" shot',
      ],
      user.env,
    );
    expect(result.stderr).not.toContain("error");
    expect(result.code).toBe(0);
    // The run's row: its provider GitHub, the passed mark, the passed text. The mark is in the success color on the
    // selected row and muted elsewhere (where the cursor stays after the refresh varies), so either is the row's colors.
    const row = result.stdout.split("\n").find(line => line.includes("CI #814 passed")) ?? "";
    expect(row).toMatch(/«[^:»]*: GitHub »/);
    expect(row).toMatch(/«(success[^:»]*:✓ »|foregroundMuted:✓ CI #814 passed)/);
  },
  { timeout: 120_000 },
);

atOnce(
  "the compiled fake CLIs (the Windows way) answer as snyk and npm",
  async () => {
    const bin = join(sandbox, "compiled-bin");
    mkdirSync(bin, { recursive: true });
    installFakeCli(bin, ["snyk", "npm"], true);
    const extension = process.platform === "win32" ? ".exe" : "";
    const run = (name: string, args: string[]) => {
      const result = Bun.spawnSync([join(bin, `${name}${extension}`), ...args]);
      return { code: result.exitCode, stdout: result.stdout.toString().trim() };
    };
    expect(run("snyk", ["--version"])).toEqual({ code: 0, stdout: "1.1300.0 (demo)" });
    expect(run("npm", ["view", "minimist", "versions", "--json"])).toEqual({
      code: 0,
      stdout: JSON.stringify(["1.2.5", "1.2.6", "1.2.7", "1.2.8"]),
    });
  },
  { timeout: 120_000 },
);

atOnce(
  "--live moves the world on by itself without keeping the app running once it quits",
  async () => {
    const world = buildWorld(parseDemoOptions(["--live", "60"]), Date.now());
    try {
      const started = performance.now();
      const app = Bun.spawn(
        [process.execPath, "--preload", join(import.meta.dir, "fake-fetch.ts"), "-e", "console.log('quit')"],
        { cwd: repoRoot, env: world.env, stdout: "pipe", stderr: "pipe" },
      );
      expect(await app.exited).toBe(0);
      // Under `--live 60` a timer kept alive would hold it at least 60 s: well under that, it quit on its own. (Not 10 s:
      // a loaded Windows ARM64 runner took 14 to start Bun and quit.)
      expect(performance.now() - started).toBeLessThan(45_000);
    } finally {
      await removeFolder(world.root);
    }
  },
  { timeout: 120_000 },
);
