import { expect, test } from "bun:test";
import { OPENSHIFT_EVENTS_TAB, OPENSHIFT_ID } from "../../../core/openshift/id";
import type { GraphBadge } from "../../../core/provider-model";
import { OPENSHIFT_GRAPH_COLUMNS } from "./graph-columns";

test("a namespace's badge in the graph opens the Resources tab on that namespace", () => {
  const badge: GraphBadge = {
    namespaces: [{ namespace: "payments-dev", state: "live" }],
    latestRunAt: "",
    latestStatus: "pass",
  } as GraphBadge;
  expect(OPENSHIFT_GRAPH_COLUMNS.refs?.("a".repeat(40), badge)).toEqual([
    { name: "payments-dev", open: { tab: OPENSHIFT_ID, entry: "namespace:payments-dev" } },
  ]);
});

test("a click on its Resources counts opens the Resources tab, on its Events counts the Events tab; an empty one, nothing", () => {
  const sha = "a".repeat(40);
  const resources: GraphBadge = {
    sha,
    badge: "pass",
    passCount: 2,
    failCount: 0,
    runningCount: 0,
    lanes: { live: { failCount: 0, passCount: 2, runningCount: 0, unknownCount: 0 } },
    latestRunAt: "",
    latestStatus: "pass",
  };
  expect(OPENSHIFT_GRAPH_COLUMNS.opens?.(sha, resources)).toEqual([OPENSHIFT_ID, undefined]);
  expect(OPENSHIFT_GRAPH_COLUMNS.opens?.(sha, undefined)).toEqual([undefined, undefined]);
  const both: GraphBadge = { ...resources, counts: { warnings: 1 } };
  expect(OPENSHIFT_GRAPH_COLUMNS.opens?.(sha, both)?.[1]).toBe(OPENSHIFT_EVENTS_TAB);
});
