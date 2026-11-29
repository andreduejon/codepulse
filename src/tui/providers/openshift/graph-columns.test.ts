import { expect, test } from "bun:test";
import { OPENSHIFT_ID } from "../../../core/openshift/id";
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
