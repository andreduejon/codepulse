import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "../src/adapters/git/repo-git";
import { removeFolder } from "../src/testing/remove-folder";
import { waitFor } from "../src/testing/wait";

/**
 * Quitting during a fetch from a remote that never answers: the app ends within seconds, not at the fetch's limit
 * (5 minutes), and leaves no Git or helper (`git-remote-http`, an ssh) running. The quit comes as `q`, or as a signal
 * that OpenTUI answers by closing the screen (Ctrl+C in a terminal, the terminal closing). `q` from each view: the
 * providers polling there (Jenkins, OpenShift, Sonar) keep nothing running either.
 */
const runs = [
  ...["git", "jenkins", "openshift", "sonar", "dashboard"].map(view => ({ how: "q", view })),
  { how: "SIGTERM", view: "jenkins" },
  { how: "SIGHUP", view: "jenkins" },
];
for (const { how, view } of runs) {
  test(`${how} during a fetch in the ${view} view stops the fetch and what it started, and the app ends`, async () => {
    if (process.platform === "win32") return;
    // Accepts, and never answers: as a server behind a firewall that drops what comes after the handshake.
    let connected = false;
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: () => {
          connected = true;
        },
        data: () => {},
      },
    });
    const url = `http://127.0.0.1:${server.port}/repo.git`;
    const helpers = () =>
      Bun.spawnSync(["pgrep", "-f", `127.0.0.1:${server.port}/`])
        .stdout.toString()
        .trim();
    const repo = await mkdtemp(join(tmpdir(), "codepulse-quit-"));
    let killApp = () => {};
    try {
      const git = (...args: string[]) =>
        runGit(repo, ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args]);
      await git("init", "-q");
      await writeFile(join(repo, "a.txt"), "a\n");
      await git("add", ".");
      await git("commit", "-q", "-m", "the only commit");
      await git("remote", "add", "origin", url);
      const child = Bun.spawn(
        [process.execPath, join(import.meta.dir, "fixtures", "quit-during-fetch.fixture.tsx"), repo, view],
        {
          cwd: join(import.meta.dir, ".."),
          // Without it Bun hands on the environment it started with: the app would write to the real settings.
          env: process.env,
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      killApp = () => child.kill("SIGKILL");
      await waitFor(() => connected, { what: "the fetch to reach the server", timeoutMs: 30_000 });
      child.stdin.write(`${how}\n`);
      await child.stdin.flush();
      // Seconds, not the fetch's 5 minutes: a loaded runner stretches the rest.
      await waitFor(() => child.exitCode !== null || child.signalCode !== null, {
        what: "the app to end",
        timeoutMs: 20_000,
      });
      expect(child.exitCode).toBe(0);
      await waitFor(() => helpers() === "", { what: "the fetch's helpers to stop", timeoutMs: 10_000 });
    } finally {
      killApp();
      Bun.spawnSync(["pkill", "-9", "-f", `127.0.0.1:${server.port}/`]);
      server.stop(true);
      await removeFolder(repo);
    }
  }, 60_000);
}
