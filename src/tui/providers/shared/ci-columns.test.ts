import { expect, test } from "bun:test";
import type { GraphBadge } from "../../../core/provider-model";
import { createThemeState } from "../../context/theme";
import { JENKINS_GRAPH_COLUMNS } from "../jenkins/module";
import { CI_GRAPH_COLUMNS, ciGraphColumns } from "./ci-columns";

const SHA = "a".repeat(40);
const withCounts = { failCount: 1, passCount: 0, runningCount: 0, latestRunAt: "", latestStatus: "fail" } as GraphBadge;

test("a click on a CI provider's counts opens its runs tab; on a commit with no runs, nothing: the click only selects", () => {
  const columns = ciGraphColumns("cancelled", "github-actions");
  expect(columns.opens?.(SHA, withCounts)).toEqual(["github-actions", undefined]);
  expect(columns.opens?.(SHA, undefined)).toEqual([undefined, undefined]);
  expect(CI_GRAPH_COLUMNS.opens).toBeUndefined();
});

test("Jenkins's counts open its builds tab too", () => {
  expect(JENKINS_GRAPH_COLUMNS.opens?.(SHA, withCounts)).toEqual(["jenkins", undefined]);
});

test("the overview says a commit the provider never asked about (past the fetch size) is not fetched, not that it has no runs", () => {
  const theme = createThemeState().theme();
  const asked = new Set([SHA]);
  const columns = ciGraphColumns("cancelled", "github-actions", sha => asked.has(sha));
  const other = "b".repeat(40);
  expect(columns.overview(other, undefined, theme)).toEqual([{ text: "not fetched" }]);
  expect(columns.overview(SHA, undefined, theme)).toEqual([{ text: "no runs" }]);
  // Without a way to tell, as before: no runs.
  expect(CI_GRAPH_COLUMNS.overview(other, undefined, theme)).toEqual([{ text: "no runs" }]);
});
