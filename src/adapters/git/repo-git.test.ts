import { expect, test } from "bun:test";
import { join } from "node:path";
import { getRepoRoot } from "./repo";
import { runGit } from "./repo-git";

const missing = join(import.meta.dir, "no-such-folder-for-codepulse");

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
    slowMs: 50,
    timeoutMs: 400,
  });
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr).toContain("timed out");
  const events = getDebugEvents().filter(event => event.message.includes("sleepy"));
  // Newest first, as the debug log lists them.
  expect(events.map(event => event.status)).toEqual(["timed out", "still running"]);
}, 10_000);
