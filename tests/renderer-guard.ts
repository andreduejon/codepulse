/**
 * Test preload: every test closes the screens it opened before the next test starts. OpenTUI closes a renderer in a later
 * turn than `destroy()`, so a screen left open, or only destroyed, can still be closing while the next test draws: on a
 * slow runner its native side then refuses with `WrongContext`. After each test this closes what is still open, waits
 * until every screen is closed, and fails the test that left one open.
 */
import { afterEach } from "bun:test";
import { closeRenderers } from "../src/testing/render";

afterEach(async () => {
  const left = await closeRenderers();
  if (left === 0) return;
  throw new Error(
    `This test left ${left === 1 ? "a renderer" : `${left} renderers`} open: end it with await setup.dispose().`,
  );
});
