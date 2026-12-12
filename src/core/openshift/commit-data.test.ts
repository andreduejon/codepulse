/** A live list's slices: what a failed one keeps of the last list. */
import { expect, test } from "bun:test";
import { keepFailedLiveSlices } from "./commit-data";
import type { OpenShiftListedInventory, OpenShiftResource } from "./types";

const deployment = (name: string, status: OpenShiftResource["status"]): OpenShiftResource => ({
  id: `Deployment:ns:${name}`,
  kind: "Deployment",
  namespace: "ns",
  name,
  status,
  imageRefs: [],
});

const listed = (resources: OpenShiftResource[], failed: boolean): OpenShiftListedInventory => ({
  resources,
  controllers: [],
  failures: failed ? [{ namespace: "ns", kind: "Deployment", path: "/deployments", error: "timed out" }] : [],
  successfulRequests: failed ? 0 : 1,
  error: failed ? "timed out" : null,
  resourceVersions: new Map(),
});

test("a list that failed part way keeps the last list's others, and what it read shows as it is now, once", () => {
  const previous = listed([deployment("api", "fail"), deployment("web", "pass")], false);
  // The list failed after its first page: the api recovered since, the web wasn't read.
  const next = listed([deployment("api", "pass")], true);
  const kept = keepFailedLiveSlices(previous, next);
  expect(kept.resources.map(r => [r.name, r.status])).toEqual([
    ["api", "pass"],
    ["web", "pass"],
  ]);
});
