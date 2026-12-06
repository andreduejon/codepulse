import { expect, test } from "bun:test";
import { join } from "node:path";

test("a test that leaves fetch replaced, or asks a server beyond this machine, fails, saying so", () => {
  const run = Bun.spawnSync([process.execPath, "test", join(import.meta.dir, "fixtures", "leaky-fetch.fixture.ts")], {
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, FORCE_COLOR: "0" },
  });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(output).toContain("left globalThis.fetch replaced");
  expect(output).toContain("(fail) leaves fetch replaced");
  // Only failures are listed: the other one passed.
  expect(output).not.toContain("(fail) gets the real fetch back");
  expect(output).toContain("asked a server beyond this machine (mock it): https://api.github.com/repos/o/r/pulls");
  expect(output).toContain("(fail) asks a server beyond this machine");
  expect(output).toMatch(/ 1 pass\n 2 fail/);
}, 60_000);
