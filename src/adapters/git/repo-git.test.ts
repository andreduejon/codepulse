import { expect, spyOn, test } from "bun:test";
import { mkdtemp, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BANNER, classifyGitFailure } from "../../core/banner";
import { removeFolder } from "../../testing/remove-folder";
import { eventually, pause, waitFor } from "../../testing/wait";
import { getRemoteUrl, getRepoRoot } from "./repo";
import { gitTimeLimitMs, runGit } from "./repo-git";

const missing = join(import.meta.dir, "no-such-folder-for-codepulse");

/** A helper's `sleep` length no other test, or another run of this file, uses: its `pgrep` and `pkill` find only it. */
const uniqueMarker = () => `60.${process.pid}${Math.floor(Math.random() * 1e6)}`;
/**
 * The sleep itself, not a Git or a shell whose command line names it: those are there before it starts, which can take
 * seconds on a loaded runner (8 runs of this file at once: up to 10 s on macOS).
 */
const helperRunning = (marker: string) =>
  Bun.spawnSync(["pgrep", "-f", `^sleep ${marker}`])
    .stdout.toString()
    .trim();

test("Git in a folder that does not exist fails like a Git error instead of throwing", async () => {
  const result = await runGit(missing, ["rev-parse", "--show-toplevel"]);
  expect(result.exitCode).not.toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("no-such-folder-for-codepulse");
});

test("`codepulse xyz` with no folder xyz: no repository root, so startup can say the folder does not exist", async () => {
  expect(await getRepoRoot(missing)).toBeNull();
});

test("a Git that hangs says so in the debug log while it runs, and stops at its time limit as a failure", async () => {
  const { clearDebugEvents, getDebugEvents } = await import("../../core/debug-events");
  clearDebugEvents();
  // An alias that sleeps stands for a Git that hangs (a lock, a slow disk).
  const result = await runGit(process.cwd(), ["-c", "alias.sleepy=!sleep 5", "sleepy"], undefined, undefined, {
    slowMs: 30,
    timeoutMs: 150,
  });
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr).toContain("timed out");
  const events = getDebugEvents().filter(event => event.message.includes("sleepy"));
  // Newest first, as the debug log lists them.
  expect(events.map(event => event.status)).toEqual(["timed out", "still running"]);
}, 10_000);

test("history reads and network commands get the long time limit, other local commands the short one", () => {
  expect(gitTimeLimitMs(["fetch", "--prune"])).toBe(300_000);
  expect(gitTimeLimitMs(["log", "--format=%H"])).toBe(300_000);
  expect(gitTimeLimitMs(["rev-list", "--count", "HEAD"])).toBe(300_000);
  expect(gitTimeLimitMs(["-c", "core.pager=cat", "log"])).toBe(300_000);
  // A blame of an old, large file reads its whole history.
  expect(gitTimeLimitMs(["blame", "--porcelain", "README.md"])).toBe(300_000);
  expect(gitTimeLimitMs(["rev-parse", "HEAD"])).toBe(60_000);
  // An argument named like one (a file called `log`) is not the command.
  expect(gitTimeLimitMs(["show", "HEAD:log"])).toBe(60_000);
});

test("a Git stopped at its time limit takes what it started along (an ssh, a helper), and returns at the limit", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  const running = () => helperRunning(marker);
  try {
    // The alias's shell starts a sleep and waits on it: Git's grandchild, as an ssh under a fetch. Left running, it
    // holds Git's output open, and the call would wait for it past the limit.
    const started = performance.now();
    const result = await runGit(
      process.cwd(),
      ["-c", `alias.slow=!sh -c 'sleep ${marker}; true'`, "slow"],
      undefined,
      undefined,
      { slowMs: 10_000, timeoutMs: 150, killGraceMs: 100 },
    );
    expect(result.stderr).toContain("timed out");
    // Not the helper's minute: a loaded runner stretches the rest (a bound of 3 s met 7 s on macOS).
    expect(performance.now() - started).toBeLessThan(30_000);
    await waitFor(() => running() === "", { what: "the helper to stop", timeoutMs: 30_000 });
  } finally {
    Bun.spawnSync(["pkill", "-f", `sleep ${marker}`]);
  }
}, 90_000);

test("a stopped Git is stopped without blocking: nothing waits on a process list while the app goes on drawing", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  const running = () => helperRunning(marker);
  const controller = new AbortController();
  const blocking = spyOn(Bun, "spawnSync");
  try {
    const call = runGit(
      process.cwd(),
      ["-c", `alias.slow=!sh -c 'sleep ${marker}; true'`, "slow"],
      controller.signal,
      undefined,
      { slowMs: 10_000, timeoutMs: 60_000 },
    );
    await waitFor(() => running(), { what: "the helper to start", timeoutMs: 30_000 });
    blocking.mockClear(); // The test's own look for the helper.
    // As the cursor moving on aborts the details' Git: nothing waits for a process list on the way.
    controller.abort();
    expect(blocking).not.toHaveBeenCalled();
    const started = performance.now();
    await call;
    // Not the helper's minute: a loaded runner stretches the rest (a bound of 3 s met 7 s on macOS).
    expect(performance.now() - started).toBeLessThan(30_000);
  } finally {
    blocking.mockRestore();
    const stopped = await waitFor(() => running() === "", { what: "the helper to stop", timeoutMs: 30_000 }).catch(
      () => false,
    );
    Bun.spawnSync(["pkill", "-f", `sleep ${marker}`]);
    expect(stopped).toBe(true);
  }
}, 90_000);

test("a helper that ignores SIGTERM (an ssh waiting on a prompt) gets SIGKILL, and the call still returns", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  try {
    const started = performance.now();
    const result = await runGit(
      process.cwd(),
      ["-c", `alias.stubborn=!sh -c 'trap "" TERM; sleep ${marker}; true'`, "stubborn"],
      undefined,
      undefined,
      { slowMs: 10_000, timeoutMs: 150, killGraceMs: 100 },
    );
    expect(result.stderr).toContain("timed out");
    // Not the helper's minute: a loaded runner stretches the rest.
    expect(performance.now() - started).toBeLessThan(30_000);
    await waitFor(() => helperRunning(marker) === "", { what: "the helper to be killed", timeoutMs: 30_000 });
  } finally {
    Bun.spawnSync(["pkill", "-9", "-f", `sleep ${marker}`]);
  }
}, 90_000);

test("a helper that misses the SIGKILL (being started just then, on macOS) gets another", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  const kill = process.kill.bind(process);
  let missed = 0;
  const kills = spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (signal !== "SIGKILL" || missed > 0) return kill(pid, signal);
    missed++;
    return true;
  });
  try {
    await runGit(
      process.cwd(),
      ["-c", `alias.stubborn=!trap "" TERM; sleep ${marker}; true`, "stubborn"],
      undefined,
      undefined,
      { slowMs: 10_000, timeoutMs: 300, killGraceMs: 100 },
    );
    await waitFor(() => helperRunning(marker) === "", { what: "the helper to be killed", timeoutMs: 10_000 });
    expect(missed).toBe(1);
  } finally {
    kills.mockRestore();
    Bun.spawnSync(["pkill", "-9", "-f", `sleep ${marker}`]);
  }
}, 30_000);

test("helpers that went on SIGTERM get no SIGKILL later: their process ids may be another's by then", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  const kills = spyOn(process, "kill");
  try {
    await runGit(process.cwd(), ["-c", `alias.slow=!sh -c 'sleep ${marker}; true'`, "slow"], undefined, undefined, {
      slowMs: 10_000,
      timeoutMs: 150,
      killGraceMs: 100,
    });
    await pause(250); // Past the 100 ms grace after which a SIGKILL would follow.
    expect(kills.mock.calls.filter(call => call[1] === "SIGKILL")).toEqual([]);
  } finally {
    kills.mockRestore();
    Bun.spawnSync(["pkill", "-f", `sleep ${marker}`]);
  }
}, 90_000);

test("a helper left holding Git's output after Git is gone doesn't keep the call waiting", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  try {
    // The alias's shell starts a sleep in the background and ends: Git is done, the sleep holds its output open.
    const result = await runGit(
      process.cwd(),
      ["-c", `alias.bg=!(sleep ${marker} &); echo done`, "bg"],
      undefined,
      undefined,
      {
        timeoutMs: 30_000,
      },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe("done");
  } finally {
    Bun.spawnSync(["pkill", "-f", `sleep ${marker}`]);
  }
}, 20_000);

test("a helper that ignores SIGTERM and holds none of Git's output still gets its SIGKILL", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  // The alias's shell holds Git's output and goes on SIGTERM. Its background sleep ignores SIGTERM and holds none of
  // it: once the shell is gone the call returns, and the sleep is still there.
  const alias = `!(trap '' TERM; exec sleep ${marker} </dev/null >/dev/null 2>&1) & wait`;
  try {
    const result = await runGit(process.cwd(), ["-c", `alias.stubborn=${alias}`, "stubborn"], undefined, undefined, {
      slowMs: 10_000,
      timeoutMs: 300,
      killGraceMs: 100,
    });
    expect(result.exitCode).toBe(124);
    await eventually(() => expect(helperRunning(marker)).toBe(""));
  } finally {
    Bun.spawnSync(["pkill", "-9", "-f", `sleep ${marker}`]);
  }
}, 20_000);

test("a helper that ignores SIGTERM still gets its SIGKILL when the app ends on its own right after stopping Git", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  // The app stops Git (any line on stdin, as quitting aborts a fetch) and has nothing left to do: Git goes at once, its
  // helper holds none of Git's output, so the app would end before the SIGKILL comes.
  const alias = `!(trap '' TERM; exec sleep ${marker} </dev/null >/dev/null 2>&1) & wait`;
  const script = `import { runGit } from ${JSON.stringify(join(import.meta.dir, "repo-git.ts"))};
const controller = new AbortController();
const call = runGit(process.cwd(), ${JSON.stringify(["-c", `alias.stubborn=${alias}`, "stubborn"])}, controller.signal, undefined, { killGraceMs: 100 });
for await (const _ of Bun.stdin.stream()) break;
controller.abort();
await call;`;
  const app = Bun.spawn([process.execPath, "-e", script], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
  try {
    await waitFor(() => helperRunning(marker), { what: "the helper to start", timeoutMs: 30_000 });
    app.stdin.write("quit\n");
    await app.stdin.end();
    await app.exited;
    await eventually(() => expect(helperRunning(marker)).toBe(""));
  } finally {
    app.kill();
    Bun.spawnSync(["pkill", "-9", "-f", `sleep ${marker}`]);
  }
}, 60_000);

test("Git running when the process exits (process.exit: a fatal error) goes with it, and what it started too", async () => {
  if (process.platform === "win32") return;
  const marker = uniqueMarker();
  // A Git whose helper runs, and process.exit (any line on stdin) while it does. Quitting the app doesn't exit so: its
  // test is tests/git-quit-during-fetch.test.ts.
  const script = `import { runGit } from ${JSON.stringify(join(import.meta.dir, "repo-git.ts"))};
void runGit(process.cwd(), ${JSON.stringify(["-c", `alias.slow=!sh -c 'sleep ${marker}; true'`, "slow"])});
for await (const _ of Bun.stdin.stream()) process.exit(0);`;
  const app = Bun.spawn([process.execPath, "-e", script], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
  try {
    await waitFor(() => helperRunning(marker), { what: "the helper to start", timeoutMs: 30_000 });
    app.stdin.write("quit\n");
    await app.stdin.flush();
    await app.exited;
    await waitFor(() => helperRunning(marker) === "", { what: "the helper to stop", timeoutMs: 30_000 });
  } finally {
    app.kill();
    Bun.spawnSync(["pkill", "-f", `sleep ${marker}`]);
  }
}, 60_000);

test("Git runs in a session of its own: no prompt of its, or of an ssh under it, reaches the app's terminal", async () => {
  if (process.platform === "win32") return;
  const group = (pid: number | string) =>
    Bun.spawnSync(["ps", "-o", "pgid=", "-p", String(pid)])
      .stdout.toString()
      .trim();
  // A new session is a new process group: the alias's shell, as an ssh would, is in Git's, not the app's.
  const result = await runGit(process.cwd(), ["-c", "alias.group=!ps -o pgid= -p $$", "group"]);
  expect(result.exitCode).toBe(0);
  expect(result.stdout.trim()).not.toBe(group(process.pid));
});

test("a status in the background leaves the index alone: a commit in another terminal never meets its lock", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse-locks-"));
  try {
    const git = (...args: string[]) => runGit(root, ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args]);
    await git("init", "-q");
    await writeFile(join(root, "a.txt"), "a\n");
    await git("add", ".");
    await git("commit", "-q", "-m", "a");
    // Same content, new time: a status that may refresh the index writes it, under index.lock.
    const later = new Date(Date.now() + 60_000);
    await utimes(join(root, "a.txt"), later, later);
    const before = await stat(join(root, ".git", "index"));
    expect((await git("status", "--porcelain")).stdout).toBe("");
    const after = await stat(join(root, ".git", "index"));
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
  } finally {
    await removeFolder(root);
  }
});

test("a fetch from a remote that asks for a password fails as an authentication error instead of asking", async () => {
  const server = Bun.serve({
    port: 0,
    fetch: () => new Response("", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="codepulse"' } }),
  });
  const root = await mkdtemp(join(tmpdir(), "codepulse-auth-"));
  try {
    await runGit(root, ["init", "-q"]);
    await runGit(root, ["remote", "add", "origin", `http://127.0.0.1:${server.port}/repo.git`]);
    // No credential helper of the user's answers for this test's server.
    const result = await runGit(root, ["-c", "credential.helper=", "fetch", "origin"]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("terminal prompts disabled");
    expect(classifyGitFailure(result.stderr)).toBe(BANNER.git.authFailed);
  } finally {
    server.stop(true);
    await removeFolder(root);
  }
});

test("a remote's token or password is never shown or copied; an ssh user, which the address needs, stays", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse-remote-"));
  try {
    await runGit(root, ["init", "-q"]);
    const shown = async (url: string) => {
      await runGit(root, ["remote", "remove", "origin"]);
      await runGit(root, ["remote", "add", "origin", url]);
      return getRemoteUrl(root);
    };
    expect(await shown("https://me:ghp_secret@github.com/org/shop.git")).toBe("https://github.com/org/shop.git");
    expect(await shown("HTTP://ghp_secret@git.example:8080/org/shop")).toBe("HTTP://git.example:8080/org/shop");
    expect(await shown("git@github.com:org/shop.git")).toBe("git@github.com:org/shop.git");
    expect(await shown("ssh://git@github.com/org/shop.git")).toBe("ssh://git@github.com/org/shop.git");
  } finally {
    await removeFolder(root);
  }
});
