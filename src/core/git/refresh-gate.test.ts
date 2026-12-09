/** The auto refresh's gate: an idle repository reads nothing, any change reads once. */
import { expect, test } from "bun:test";
import { createRefreshGate, FULL_REFRESH_MS } from "./refresh-gate";

test("an idle, watched repository skips; a ref, the working tree or the safety net reads", () => {
  let time = 0;
  const gate = createRefreshGate(() => time);
  // Nothing known yet: it reads.
  expect(gate.due("a", true)).toBe(true);
  gate.begin();
  gate.read("a", "a");
  // The same fingerprint, nothing in the working tree: nothing to read.
  time += 30_000;
  expect(gate.due("a", true)).toBe(false);
  // A commit, a fetch, a checkout: another fingerprint.
  expect(gate.due("b", true)).toBe(true);
  // An edit in the working tree.
  gate.treeChanged();
  expect(gate.dueKind("a", true)).toBe("worktree");
  expect(gate.due("a", true)).toBe(true);
  gate.begin();
  gate.read("a", "a");
  expect(gate.dueKind("a", true)).toBe("none");
  expect(gate.due("a", true)).toBe(false);
  // Not watched (the system can't, or the watch failed): only the working tree needs reading while .git is unchanged.
  expect(gate.dueKind("a", false)).toBe("worktree");
  expect(gate.due("a", false)).toBe(true);
  // No fingerprint: everything is read.
  expect(gate.dueKind(null, true)).toBe("full");
  expect(gate.due(null, true)).toBe(true);
  // The safety net.
  time += FULL_REFRESH_MS;
  expect(gate.dueKind("a", true)).toBe("full");
  expect(gate.due("a", true)).toBe(true);
});

test("a change while it reads is read next time: an edit, or the index the read itself touched", () => {
  let time = 0;
  const gate = createRefreshGate(() => time);
  gate.begin();
  gate.read("a", "a");
  // An edit lands while a read runs: begin cleared the flag before it, so it stays.
  gate.begin();
  gate.treeChanged();
  gate.read("a", "a");
  expect(gate.due("a", true)).toBe(true);
  // The fingerprint moved during the read: read again.
  gate.begin();
  gate.read("a", "b");
  time += 1;
  expect(gate.due("b", true)).toBe(true);
  gate.begin();
  gate.read("b", "b");
  expect(gate.due("b", true)).toBe(false);
  // Another repository.
  gate.reset();
  expect(gate.due("b", true)).toBe(true);
});
