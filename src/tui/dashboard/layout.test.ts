import { expect, test } from "bun:test";
import { BRANCH_MAX, BRANCH_MIN, branchColumnWidth, branchMax, cutBranch } from "./layout";

const eventRow = (branch?: string) => (branch ? { branch } : {});

test("the Branch column fits the longest branch shown, never less than its header and never more than the cut", () => {
  expect(branchColumnWidth([])).toBe("Branch".length + 1);
  expect(branchColumnWidth([eventRow("main"), eventRow()])).toBe("Branch".length + 1);
  expect(branchColumnWidth([eventRow("release/1.x"), eventRow("main")])).toBe("release/1.x".length + 1);
  expect(branchColumnWidth([eventRow("feature/payments-retry-with-a-long-name")])).toBe(BRANCH_MAX + 1);
});

test("a branch longer than the column ends in …", () => {
  expect(cutBranch("main")).toBe("main");
  expect(cutBranch("feature/payments-retry-with-a-long-name")).toBe("feature/payments-re…");
  expect(cutBranch("feature/payments-retry-with-a-long-name")).toHaveLength(BRANCH_MAX);
});

test("a narrow terminal shows less of a long branch, so the Event column keeps its room", () => {
  expect(branchMax(80)).toBe(13);
  expect(branchMax(60)).toBe(BRANCH_MIN);
  expect(branchMax(90)).toBe(15);
  expect(branchMax(100)).toBe(BRANCH_MAX);
  expect(branchColumnWidth([eventRow("feature/payments-retry-with-a-long-name")], branchMax(80))).toBe(14);
  expect(cutBranch("feature/payments-retry-with-a-long-name", 13)).toBe("feature/paym…");
});
