/** What the v0.25.0 bug hunt found in switching repositories: each case failed before its fix. */
import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, waitForFrame } from "../../testing/wait";

const first = resolve("/repo/a-first");
const second = resolve("/repo/b-second");
const knownRepos = [
  { path: first, group: "g" },
  { path: second, group: "g" },
];

test("switching to a repository with no settings opens the guided setup and writes nothing for it", async () => {
  await withSetup(
    await mountApp({ repo: first, width: 120, displayConfig: { group: "g" }, knownRepos, withoutSettings: [second] }),
    async a => {
      a.spies.backfill.mockClear();
      await a.key("ARROW_RIGHT", { shift: true });
      await waitForFrame(a.setup, "Welcome");
      expect(a.spies.backfill.mock.calls.map(([path]) => resolve(String(path)))).not.toContain(second);
    },
  );
});

test("switching repository with the Details dialog open (compact layout) leaves no details focused", async () => {
  await withSetup(
    await mountApp({
      repo: first,
      width: 100,
      displayConfig: { group: "g" },
      knownRepos,
      commits: [makeCommit({ hash: "d".repeat(40), subject: "only commit" })],
    }),
    async a => {
      await a.key("RETURN");
      expect(a.state.detailFocused()).toBe(true);
      await a.key("ARROW_RIGHT", { shift: true });
      expect(a.state.detailFocused()).toBe(false);
    },
  );
});

test("the compact Details dialog keeps the screen's keys from acting behind it: / and : open nothing, m and ? neither", async () => {
  await withSetup(
    await mountApp({
      repo: first,
      width: 100,
      commits: [makeCommit({ hash: "d".repeat(40), subject: "only commit" })],
    }),
    async a => {
      await a.key("RETURN");
      const before = a.frame();
      for (const key of ["/", ":", "m", "?", "b"]) await a.key(key);
      await a.key("z");
      expect(a.frame()).toBe(before);
      await a.key("ESCAPE");
      expect(a.state.detailFocused()).toBe(false);
    },
  );
});

test("shift+←/→ while a search, a command or a path is typed is the input's: the repository stays, and so does the text", async () => {
  await withSetup(await mountApp({ repo: first, width: 120, displayConfig: { group: "g" }, knownRepos }), async a => {
    for (const [open, text] of [
      ["/", "payments"],
      [":", "men"],
    ] as const) {
      a.setup.mockInput.pressKey(open);
      await a.setup.mockInput.typeText(text);
      await waitForFrame(a.setup, text);
      await a.key("ARROW_RIGHT", { shift: true });
      await a.key("ARROW_LEFT", { shift: true });
      await waitForFrame(a.setup, text);
      expect(resolve(a.state.repoPath())).toBe(first);
      await a.key("ESCAPE");
      await a.key("ESCAPE");
    }
    // With nothing typed, it switches.
    await a.key("ARROW_RIGHT", { shift: true });
    await eventually(() => expect(resolve(a.state.repoPath())).toBe(second));
  });
});
