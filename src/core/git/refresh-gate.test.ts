/** The auto refresh's gate: an idle repository reads nothing, any change reads once. */
import { expect, test } from "bun:test";
import { createRefreshGate, FULL_REFRESH_MS } from "./refresh-gate";

test("an idle, watched repository skips; a ref, the working tree or the safety net reads", () => {
  let time = 0;
  const gate = createRefreshGate(() => time);
  // Nothing known yet: everything is read.
  expect(gate.due("a", true)).toBe("full");
  gate.begin();
  gate.read("a", "a", "full");
  // The same fingerprint, nothing in the working tree: nothing to read.
  time += 30_000;
  expect(gate.due("a", true)).toBe("none");
  // A commit, a fetch, a checkout: another fingerprint.
  expect(gate.due("b", true)).toBe("full");
  // An edit in the working tree: its status only.
  gate.treeChanged();
  expect(gate.due("a", true)).toBe("worktree");
  gate.begin();
  gate.read("a", "a", "worktree");
  expect(gate.due("a", true)).toBe("none");
  // Not watched (the system can't, or the watch failed): the working tree each tick, while .git is unchanged.
  expect(gate.due("a", false)).toBe("worktree");
  // No fingerprint: everything is read.
  expect(gate.due(null, true)).toBe("full");
  // The safety net.
  time += FULL_REFRESH_MS;
  expect(gate.due("a", true)).toBe("full");
});

test("reads of the working tree alone don't put the safety net off, though one comes every tick without a watch", () => {
  let time = 0;
  const gate = createRefreshGate(() => time);
  gate.begin();
  gate.read("a", "a", "full");
  for (let at = 30_000; at < FULL_REFRESH_MS; at += 30_000) {
    time = at;
    expect(gate.due("a", false)).toBe("worktree");
    gate.begin();
    gate.read("a", "a", "worktree");
  }
  time = FULL_REFRESH_MS;
  expect(gate.due("a", false)).toBe("full");
  gate.begin();
  gate.read("a", "a", "full");
  time += 30_000;
  expect(gate.due("a", false)).toBe("worktree");
});

test("a change while it reads is read next time: an edit, or the index the read itself touched", () => {
  let time = 0;
  const gate = createRefreshGate(() => time);
  gate.begin();
  gate.read("a", "a", "full");
  // An edit lands while a read runs: begin cleared the flag before it, so it stays.
  gate.begin();
  gate.treeChanged();
  gate.read("a", "a", "full");
  expect(gate.due("a", true)).toBe("worktree");
  // The fingerprint moved during the read: read again.
  gate.begin();
  gate.read("a", "b", "full");
  time += 1;
  expect(gate.due("b", true)).toBe("full");
  gate.begin();
  gate.read("b", "b", "full");
  expect(gate.due("b", true)).toBe("none");
  // Another repository.
  gate.reset();
  expect(gate.due("b", true)).toBe("full");
});
