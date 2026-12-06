import { expect, test } from "bun:test";
import type { GraphRow } from "../git/types";
import { queuedCommit } from "./queue";

const row = (hash: string, parent: string | null, date: string, refs: { name: string; type: string }[] = []) =>
  ({ commit: { hash, parents: parent ? [parent] : [], commitDate: date, refs } }) as unknown as GraphRow;

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const LOCAL = "d".repeat(40);

const rows = [
  // Committed locally, not pushed: Jenkins never scanned it.
  row(LOCAL, A, "2026-12-02T14:00:00Z", [{ name: "develop", type: "branch" }]),
  row(A, B, "2026-12-02T12:00:00Z", [{ name: "origin/develop", type: "remote" }]),
  row(B, C, "2026-12-01T12:00:00Z"),
  row(C, null, "2026-11-30T12:00:00Z"),
];

test("a queued scan is the remote branch's newest commit from before it came, not the local branch's", () => {
  expect(queuedCommit(rows, "develop", "2026-12-02T15:00:00+0000")).toBe(A);
});

test("a scan that came earlier walks back along the first parents to the commit from before it", () => {
  expect(queuedCommit(rows, "develop", "2026-12-01T18:00:00+0000")).toBe(B);
  expect(queuedCommit(rows, "develop", "2026-11-30T13:00:00+0000")).toBe(C);
  expect(queuedCommit(rows, "develop", "2026-11-01T00:00:00+0000")).toBeNull();
});

test("a branch the graph doesn't have, or a time it can't read, is no commit", () => {
  expect(queuedCommit(rows, "main", "2026-12-02T15:00:00+0000")).toBeNull();
  expect(queuedCommit(rows, "develop", "soon")).toBeNull();
});
