import { describe, expect, test } from "bun:test";
import type { OpenShiftCommitData, OpenShiftResource } from "../../../core/openshift/types";
import {
  followNamespaces,
  type NamespaceData,
  newNamespaceMemory,
  resourceAction,
  resourceItemKey,
  resourceItems,
  resourceTail,
  shownNamespaces,
  targetKey,
} from "./resources-model";

const resource = (kind: OpenShiftResource["kind"], name: string, extra: Partial<OpenShiftResource> = {}) =>
  ({
    id: `${kind}/${name}`,
    kind,
    namespace: "shop",
    name,
    status: "pass",
    imageRefs: [],
    ...extra,
  }) as OpenShiftResource;

const namespace = (name: string, parts: Partial<NamespaceData> = {}): NamespaceData => ({
  namespace: name,
  builds: [],
  imageStreamTags: [],
  deployments: [],
  deploymentConfigs: [],
  pods: [],
  ...parts,
});

describe("resourceItems", () => {
  test("an open namespace's resources follow it in the drawn order: groups, then image stream tags by stream", () => {
    const shop = namespace("shop", {
      pods: [resource("Pod", "api-1")],
      deployments: [resource("Deployment", "api")],
      imageStreamTags: [resource("ImageStreamTag", "web:2"), resource("ImageStreamTag", "api:1")],
    });
    const quiet = namespace("quiet", { builds: [resource("Build", "web-3")] });
    const items = resourceItems({ namespaces: [shop, quiet], expanded: new Set(["shop"]), reload: true });
    expect(items.map(resourceItemKey)).toEqual([
      "reload",
      "namespace:shop",
      "resource:Deployment/api",
      "resource:Pod/api-1",
      "resource:ImageStreamTag/api:1",
      "resource:ImageStreamTag/web:2",
      "namespace:quiet",
    ]);
    expect(resourceItems({ namespaces: [quiet], expanded: new Set(), reload: false }).map(resourceItemKey)).toEqual([
      "namespace:quiet",
    ]);
  });

  test("a namespace without resources is not shown", () => {
    const data = { namespaces: [namespace("empty"), namespace("shop", { pods: [resource("Pod", "a")] })] };
    expect(shownNamespaces(data as OpenShiftCommitData).map(ns => ns.namespace)).toEqual(["shop"]);
    expect(shownNamespaces(null)).toEqual([]);
  });

  test("a resource's tail, the target's row and Enter's action", () => {
    expect(resourceTail(resource("Build", "b", { cacheOnly: true }))).toBe(" (cached)");
    expect(resourceTail(resource("Deployment", "d", { scaledToZero: true }))).toBe("  0 replicas");
    expect(targetKey("namespace:shop")).toBe("namespace:shop");
    expect(targetKey("Build/web-3")).toBe("resource:Build/web-3");
    const can = { reload: true, loaded: false, expanded: new Set(["shop"]) };
    expect(resourceAction({ kind: "reload" }, can)).toBe("load");
    expect(resourceAction({ kind: "reload" }, { ...can, loaded: true })).toBe("reload");
    expect(resourceAction({ kind: "reload" }, { ...can, reload: false })).toBeNull();
    expect(resourceAction({ kind: "namespace", namespace: "shop" }, can)).toBe("collapse");
    expect(resourceAction({ kind: "namespace", namespace: "other" }, can)).toBe("expand");
    expect(resourceAction({ kind: "resource", resource: resource("Pod", "a") }, can)).toBe("open");
    expect(resourceAction(undefined, can)).toBeNull();
  });
});

describe("followNamespaces", () => {
  test("a new commit opens every namespace, the same one keeps the user's choice and opens new ones", () => {
    const kept = newNamespaceMemory();
    const first = followNamespaces(kept, "a", ["shop", "web"], new Set());
    expect(first).toEqual({ expanded: new Set(["shop", "web"]), newCommit: true });

    const closed = new Set(["web"]);
    const same = followNamespaces(kept, "a", ["shop", "web"], closed);
    expect(same.newCommit).toBe(false);
    expect(same.expanded).toBe(closed);

    const added = followNamespaces(kept, "a", ["shop", "web", "jobs"], closed);
    expect(added.expanded).toEqual(new Set(["web", "jobs"]));
    expect(kept.expanded).toBe(added.expanded);

    expect(followNamespaces(kept, "b", ["shop"], added.expanded)).toEqual({
      expanded: new Set(["shop"]),
      newCommit: true,
    });
  });
});
