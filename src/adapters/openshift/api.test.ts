import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { clearDebugEvents, getDebugEvents } from "../../core/debug-events";
import { OPENSHIFT_BANNER } from "../../core/openshift/banner";
import {
  buildOpenShiftCommitMap,
  buildOpenShiftGraphBadges,
  buildOpenShiftNamespaceMarkers,
  commitLabelSelector,
  commitShaFromItem,
  openShiftBadgeCounts,
  resourceFromWatchObject,
} from "../../core/openshift/resources";
import type { OpenShiftCommitData, OpenShiftResource } from "../../core/openshift/types";
import { linkWarningsToCommits } from "../../core/openshift/warnings";
import { makeOpenShiftResource } from "../../testing/fixtures";
import {
  fetchOpenShiftEvents,
  fetchOpenShiftInventory,
  fetchOpenShiftResources,
  fetchOpenShiftWarnings,
  MAX_LIST_ITEMS,
  MAX_LIST_PAGES,
} from "./api";

const SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const CFG = { serverUrl: "https://openshift.example.com", namespaces: ["ns"], commitShaAnnotation: "dev/commit-sha" };
const TEAM_CFG = { ...CFG, namespaces: ["team-one"] };
const jsonItems = (items: unknown[], metadata?: Record<string, unknown>) =>
  Response.json(metadata ? { items, metadata } : { items });
const res = (overrides: Partial<OpenShiftResource>) =>
  makeOpenShiftResource({ namespace: "ns", status: "pass", ...overrides });

async function withMockFetch<T>(
  handler: (url: string, parsed: URL) => Promise<Response> | Response,
  run: (urls: string[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    return handler(url, new URL(url));
  }) as unknown as typeof fetch;
  try {
    return await run(urls);
  } finally {
    globalThis.fetch = original;
  }
}

beforeEach(clearDebugEvents);
afterEach(clearDebugEvents);

describe("fetchOpenShiftInventory", () => {
  test("maps OpenShift Build phase Complete to pass", async () => {
    await withMockFetch(
      url =>
        url.includes("/builds")
          ? jsonItems([
              {
                metadata: { name: "build-1", annotations: { "dev/commit-sha": SHA } },
                status: { phase: "Complete", outputDockerImageReference: "image-registry/ns/app@sha256:abc123" },
              },
            ])
          : jsonItems([]),
      async () => {
        const result = await fetchOpenShiftInventory(CFG, "token");
        expect(result.error).toBeNull();
        expect(result.data.get(SHA)?.namespaces[0].builds[0].status).toBe("pass");
      },
    );
  });

  test("maps official Build phases and unresolved ImageStreamTags conservatively", async () => {
    await withMockFetch(
      url => {
        if (url.includes("/builds")) {
          return jsonItems(
            ["New", "Pending", "Running", "Failed", "Error", "Cancelled", "Mystery"].map(phase => ({
              metadata: { name: phase === "Mystery" ? "mystery" : phase, annotations: { "dev/commit-sha": SHA } },
              status: { phase },
            })),
          );
        }
        if (url.includes("/imagestreamtags")) {
          return jsonItems([
            {
              metadata: { name: "resolved", annotations: { "dev/commit-sha": SHA } },
              image: { dockerImageReference: "app@sha256:abc" },
            },
            { metadata: { name: "unresolved", annotations: { "dev/commit-sha": SHA } }, image: {} },
          ]);
        }
        return jsonItems([]);
      },
      async () => {
        const result = await fetchOpenShiftInventory({ ...CFG, serverUrl: "https://example.com" }, "token");
        const ns = result.data.get(SHA)?.namespaces[0];
        expect(ns?.builds.map(r => [r.name, r.status])).toEqual([
          ["New", "running"],
          ["Pending", "running"],
          ["Running", "running"],
          ["Failed", "fail"],
          ["Error", "fail"],
          ["Cancelled", "cancelled"],
          ["mystery", "unknown"],
        ]);
        expect(ns?.imageStreamTags.map(r => [r.name, r.status])).toEqual([
          ["resolved", "pass"],
          ["unresolved", "unknown"],
        ]);
      },
    );
  });

  test("retains successful kinds and reports each failed kind", async () => {
    await withMockFetch(
      url => {
        if (url.includes("/builds")) return new Response("forbidden", { status: 403 });
        if (url.includes("/deploymentconfigs")) return new Response("unavailable", { status: 503 });
        if (url.includes("/imagestreamtags"))
          return jsonItems([{ metadata: { name: "app:latest", annotations: { "dev/commit-sha": SHA } }, image: {} }]);
        return jsonItems([]);
      },
      async urls => {
        const result = await fetchOpenShiftInventory(TEAM_CFG, "token");
        expect(new Set(urls)).toHaveLength(7);
        expect(urls.every(url => url.includes("/namespaces/team-one/"))).toBe(true);
        expect(result.data.get(SHA)?.namespaces[0].imageStreamTags).toHaveLength(1);
        expect(result.failures).toEqual([
          expect.objectContaining({ namespace: "team-one", kind: "Build", error: expect.stringContaining("403") }),
          expect.objectContaining({
            namespace: "team-one",
            kind: "DeploymentConfig",
            error: expect.stringContaining("503"),
          }),
        ]);
        expect(result.error).toBe(OPENSHIFT_BANNER.inventoryPartial);
      },
    );
  });

  test("fetches every list page and keeps final resource version", async () => {
    await withMockFetch(
      (url, parsed) => {
        if (!url.includes("/pods")) return jsonItems([], { resourceVersion: "1" });
        return parsed.searchParams.get("continue")
          ? jsonItems([{ metadata: { name: "pod-2" }, status: {} }], { resourceVersion: "11" })
          : jsonItems([{ metadata: { name: "pod-1" }, status: {} }], {
              continue: "token/one+two=",
              resourceVersion: "10",
            });
      },
      async urls => {
        const result = await fetchOpenShiftResources(TEAM_CFG, "token", undefined, "full");
        const podUrls = urls.filter(url => url.includes("/pods"));
        expect(podUrls).toHaveLength(2);
        expect(podUrls[1]).toContain("continue=token%2Fone%2Btwo%3D");
        expect(result.resources.filter(r => r.kind === "Pod").map(r => r.name)).toEqual(["pod-1", "pod-2"]);
        expect(result.resourceVersions.get("team-one:Pod")).toBe("11");
        expect(result.error).toBeNull();
      },
    );
  });

  test("retains pages and warns when continuation token repeats", async () => {
    let podRequests = 0;
    await withMockFetch(
      url =>
        url.includes("/pods")
          ? jsonItems([{ metadata: { name: `pod-${++podRequests}` }, status: {} }], {
              continue: "same-token",
              resourceVersion: String(podRequests),
            })
          : jsonItems([]),
      async () => {
        const result = await fetchOpenShiftResources(TEAM_CFG, "token");
        expect(podRequests).toBe(2);
        expect(result.resources.filter(r => r.kind === "Pod")).toHaveLength(2);
        expect(result.error).toBe(OPENSHIFT_BANNER.inventoryPartial);
        expect(result.failures).toContainEqual(
          expect.objectContaining({ kind: "Pod", error: expect.stringContaining("pagination token repeated") }),
        );
        expect(getDebugEvents()).toContainEqual(
          expect.objectContaining({
            source: "OpenShift",
            message: expect.stringContaining("pagination token repeated"),
          }),
        );
      },
    );
  });

  test("stops at page safety limit and preserves fetched pages", async () => {
    let podRequests = 0;
    await withMockFetch(
      url =>
        url.includes("/pods")
          ? jsonItems([{ metadata: { name: `pod-${++podRequests}` }, status: {} }], {
              continue: `token-${podRequests}`,
              resourceVersion: String(podRequests),
            })
          : jsonItems([]),
      async () => {
        const result = await fetchOpenShiftResources(TEAM_CFG, "token");
        expect(podRequests).toBe(MAX_LIST_PAGES);
        expect(result.resources.filter(r => r.kind === "Pod")).toHaveLength(MAX_LIST_PAGES);
        expect(result.error).toBe(OPENSHIFT_BANNER.inventoryPartial);
        expect(result.failures).toContainEqual(
          expect.objectContaining({ kind: "Pod", error: expect.stringContaining(`${MAX_LIST_PAGES} pages`) }),
        );
      },
    );
  });

  test("stops at item safety limit and preserves capped items", async () => {
    await withMockFetch(
      url =>
        url.includes("/pods")
          ? jsonItems(
              Array.from({ length: MAX_LIST_ITEMS + 1 }, (_, i) => ({ metadata: { name: `pod-${i}` }, status: {} })),
              { continue: "more", resourceVersion: "1" },
            )
          : jsonItems([]),
      async () => {
        const result = await fetchOpenShiftResources(TEAM_CFG, "token");
        expect(result.resources.filter(r => r.kind === "Pod")).toHaveLength(MAX_LIST_ITEMS);
        expect(result.error).toBe(OPENSHIFT_BANNER.inventoryPartial);
        expect(result.failures).toContainEqual(
          expect.objectContaining({ kind: "Pod", error: expect.stringContaining(`${MAX_LIST_ITEMS} items`) }),
        );
      },
    );
  });

  test("preserves prior pages when a later page fails", async () => {
    await withMockFetch(
      (url, parsed) => {
        if (!url.includes("/pods")) return jsonItems([]);
        if (parsed.searchParams.has("continue")) return new Response("unavailable", { status: 400 });
        return jsonItems([{ metadata: { name: "pod-1" }, status: {} }], { continue: "next", resourceVersion: "1" });
      },
      async () => {
        const result = await fetchOpenShiftResources(TEAM_CFG, "token");
        expect(result.resources.filter(r => r.kind === "Pod").map(r => r.name)).toEqual(["pod-1"]);
        expect(result.error).toBe(OPENSHIFT_BANNER.inventoryPartial);
        expect(result.failures).toContainEqual(
          expect.objectContaining({ kind: "Pod", error: expect.stringContaining("400") }),
        );
      },
    );
  });

  test("aborts pagination without reporting a partial inventory", async () => {
    const ctrl = new AbortController();
    let podRequests = 0;
    await withMockFetch(
      url => {
        if (!url.includes("/pods")) return jsonItems([]);
        if (++podRequests === 1)
          return jsonItems([{ metadata: { name: "pod-1" }, status: {} }], { continue: "next", resourceVersion: "1" });
        ctrl.abort();
        throw new DOMException("The operation was aborted.", "AbortError");
      },
      async () => {
        await expect(fetchOpenShiftResources(TEAM_CFG, "token", ctrl.signal)).rejects.toMatchObject({
          name: "AbortError",
        });
        expect(getDebugEvents().every(event => event.status !== "error")).toBe(true);
      },
    );
  });

  test("does not request invalid namespace path segments", async () => {
    await withMockFetch(
      () => jsonItems([]),
      async urls => {
        const result = await fetchOpenShiftInventory({ ...CFG, namespaces: ["../admin"] }, "token");
        expect(urls).toHaveLength(0);
        expect(result.failures).toHaveLength(7);
        expect(result.error).toBe(OPENSHIFT_BANNER.invalidNamespace);
      },
    );
  });

  test("correlates unannotated resources only through immutable image digests", () => {
    const map = buildOpenShiftCommitMap([
      res({
        id: "app:latest",
        kind: "ImageStreamTag",
        name: "app:latest",
        imageRefs: ["registry/ns/app:latest", "sha256:abc123"],
        commitSha: SHA,
      }),
      res({ id: "tag-only", kind: "Deployment", name: "tag-only", imageRefs: ["registry/ns/app:latest"] }),
      res({ id: "digest", kind: "Pod", name: "digest", imageRefs: ["registry/ns/app@sha256:abc123"] }),
    ]);
    expect(map.get(SHA)?.namespaces[0].imageStreamTags).toHaveLength(1);
    expect(map.get(SHA)?.namespaces[0].deployments).toHaveLength(0);
    expect(map.get(SHA)?.namespaces[0].pods.map(p => p.name)).toEqual(["digest"]);
  });

  test("associates unlabeled pods through a labeled Deployment selector", () => {
    const map = buildOpenShiftCommitMap([
      res({
        id: "Deployment:ns:app",
        kind: "Deployment",
        name: "app",
        status: "running",
        commitSha: SHA,
        podSelector: { app: "svc" },
      }),
      res({ id: "Pod:ns:app-1", kind: "Pod", name: "app-1", status: "running", labels: { app: "svc" } }),
    ]);
    expect(map.get(SHA)?.namespaces[0].pods.map(item => item.name)).toEqual(["app-1"]);
  });

  test("during a rollout an old pod stays with the commit its image is from, and so does its ReplicaSet's warning", () => {
    const OLD = "a".repeat(40);
    const NEW = "b".repeat(40);
    const pod = (name: string, digest: string, owner: string) =>
      res({
        id: `Pod:ns:${name}`,
        name,
        status: "running",
        imageRefs: [`app@sha256:${digest}`],
        labels: { app: "svc" },
        ownerReferences: [{ kind: "ReplicaSet", uid: owner }],
      });
    const tag = (sha: string, digest: string) =>
      res({
        id: `ImageStreamTag:ns:app:${sha[0]}`,
        kind: "ImageStreamTag",
        name: `app:${sha[0]}`,
        imageRefs: [`sha256:${digest}`],
        commitSha: sha,
      });
    const deployment = res({
      id: "Deployment:ns:app",
      uid: "deploy-uid",
      kind: "Deployment",
      name: "app",
      status: "running",
      commitSha: NEW,
      podSelector: { app: "svc" },
    });
    const controllers = [
      {
        kind: "ReplicaSet" as const,
        namespace: "ns",
        uid: "old-rs",
        createdAt: "2026-03-02T08:00:00Z",
        ownerReferences: [{ kind: "Deployment", uid: "deploy-uid" }],
      },
      {
        kind: "ReplicaSet" as const,
        namespace: "ns",
        uid: "new-rs",
        createdAt: "2026-03-02T10:00:00Z",
        ownerReferences: [{ kind: "Deployment", uid: "deploy-uid" }],
      },
    ];
    const map = buildOpenShiftCommitMap(
      [
        tag(OLD, "aaa111"),
        tag(NEW, "bbb222"),
        deployment,
        pod("app-old", "aaa111", "old-rs"),
        pod("app-new", "bbb222", "new-rs"),
      ],
      controllers,
    );
    expect(map.get(OLD)?.namespaces[0]?.pods.map(i => i.name)).toEqual(["app-old"]);
    expect(map.get(NEW)?.namespaces[0]?.pods.map(i => i.name)).toEqual(["app-new"]);
    const linked = linkWarningsToCommits(
      [
        {
          id: "event-old-rs",
          namespace: "ns",
          kind: "ReplicaSet",
          name: "app-old",
          uid: "old-rs",
          reason: "FailedCreate",
          message: "Error creating: pods is forbidden",
          count: 1,
          firstSeen: "2026-03-02T08:30:00Z",
          lastSeen: "2026-03-02T08:30:00Z",
        },
      ],
      map,
      controllers,
    );
    expect([...linked.keys()]).toEqual([OLD]);
  });

  test("keeps every ImageStreamTag when they share an ImageStream uid", () => {
    const tag = (name: string) =>
      res({
        id: `ImageStreamTag:ns:${name}`,
        kind: "ImageStreamTag",
        name,
        imageRefs: ["sha256:abc"],
        commitSha: SHA,
        uid: "shared-imagestream-uid",
      });
    const map = buildOpenShiftCommitMap([tag("app:develop-internal"), tag("app:develop-external")]);
    expect(map.get(SHA)?.namespaces[0].imageStreamTags.map(item => item.name)).toEqual([
      "app:develop-internal",
      "app:develop-external",
    ]);
  });

  test("associates digest-matched Pods to owning Deployments through ReplicaSets", () => {
    const map = buildOpenShiftCommitMap(
      [
        res({
          id: "istag",
          kind: "ImageStreamTag",
          name: "app:latest",
          imageRefs: ["app@sha256:abc123"],
          commitSha: SHA,
        }),
        res({ id: "deployment", uid: "deployment-uid", kind: "Deployment", name: "app", imageRefs: ["app:latest"] }),
        res({
          id: "pod",
          uid: "pod-uid",
          name: "app-pod",
          imageRefs: ["app@sha256:abc123"],
          ownerReferences: [{ kind: "ReplicaSet", uid: "replicaset-uid" }],
        }),
      ],
      [
        {
          kind: "ReplicaSet",
          namespace: "ns",
          uid: "replicaset-uid",
          ownerReferences: [{ kind: "Deployment", uid: "deployment-uid" }],
        },
      ],
    );
    expect(map.get(SHA)?.namespaces[0].pods.map(r => r.name)).toEqual(["app-pod"]);
    expect(map.get(SHA)?.namespaces[0].deployments.map(r => r.name)).toEqual(["app"]);
  });

  test("associates digest-matched Pods to owning DeploymentConfigs through ReplicationControllers", () => {
    const map = buildOpenShiftCommitMap(
      [
        res({ id: "build", kind: "Build", name: "build-1", imageRefs: ["app@sha256:def456"], commitSha: SHA }),
        res({ id: "dc", uid: "dc-uid", kind: "DeploymentConfig", name: "app", imageRefs: ["app:latest"] }),
        res({
          id: "pod",
          name: "app-pod",
          imageRefs: ["app@sha256:def456"],
          ownerReferences: [{ kind: "ReplicationController", uid: "rc-uid" }],
        }),
      ],
      [
        {
          kind: "ReplicationController",
          namespace: "ns",
          uid: "rc-uid",
          ownerReferences: [{ kind: "DeploymentConfig", uid: "dc-uid" }],
        },
      ],
    );
    expect(map.get(SHA)?.namespaces[0].deploymentConfigs.map(r => r.name)).toEqual(["app"]);
  });

  test("does not infer workloads from terminating Pods or owner names", () => {
    const map = buildOpenShiftCommitMap([
      res({
        id: "istag",
        kind: "ImageStreamTag",
        name: "app:latest",
        imageRefs: ["app@sha256:abc123"],
        commitSha: SHA,
      }),
      res({ id: "deployment", uid: "deployment-uid", kind: "Deployment", name: "app", imageRefs: ["app:latest"] }),
      res({
        id: "pod",
        name: "app-pod",
        imageRefs: ["app@sha256:abc123"],
        terminating: true,
        ownerReferences: [{ kind: "ReplicaSet", uid: "missing" }],
      }),
    ]);
    expect(map.get(SHA)?.namespaces[0].pods).toHaveLength(0);
    expect(map.get(SHA)?.namespaces[0].deployments).toHaveLength(0);
  });

  test("maps workload and pod health states with correct precedence", async () => {
    const tpl = { template: { spec: { containers: [{ image: "app@sha256:abc" }] } } };
    await withMockFetch(
      url => {
        if (url.includes("/imagestreamtags"))
          return jsonItems([
            {
              metadata: { name: "app:latest", annotations: { "dev/commit-sha": SHA } },
              image: { dockerImageReference: "app@sha256:abc" },
            },
          ]);
        if (url.includes("/deployments")) {
          return jsonItems([
            {
              metadata: { name: "degraded" },
              spec: tpl,
              status: {
                conditions: [
                  { type: "Available", status: "True" },
                  { type: "Degraded", status: "True" },
                ],
              },
            },
            {
              metadata: { name: "progressing" },
              spec: tpl,
              status: { conditions: [{ type: "Progressing", status: "True" }] },
            },
            {
              metadata: { name: "available", generation: 3 },
              spec: { replicas: 2, ...tpl },
              status: {
                observedGeneration: 3,
                replicas: 2,
                updatedReplicas: 2,
                availableReplicas: 2,
                unavailableReplicas: 0,
                conditions: [
                  { type: "Available", status: "True" },
                  { type: "Progressing", status: "True", reason: "NewReplicaSetAvailable" },
                ],
              },
            },
            {
              metadata: { name: "stale", generation: 4 },
              spec: { replicas: 2, ...tpl },
              status: {
                observedGeneration: 3,
                replicas: 2,
                updatedReplicas: 2,
                availableReplicas: 2,
                conditions: [{ type: "Available", status: "True" }],
              },
            },
            {
              metadata: { name: "deadline", generation: 3 },
              spec: { replicas: 2, ...tpl },
              status: {
                observedGeneration: 3,
                replicas: 2,
                updatedReplicas: 1,
                availableReplicas: 1,
                conditions: [{ type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded" }],
              },
            },
            {
              metadata: { name: "scaled-zero", generation: 3 },
              spec: { replicas: 0, ...tpl },
              status: { observedGeneration: 3 },
            },
            {
              metadata: { name: "paused-stale", generation: 4 },
              spec: { paused: true, replicas: 2, ...tpl },
              status: { observedGeneration: 3, replicas: 2, updatedReplicas: 2, availableReplicas: 2 },
            },
            { metadata: { name: "unknown" }, spec: tpl, status: {} },
          ]);
        }
        if (url.includes("/pods")) {
          return jsonItems([
            {
              metadata: { name: "starting" },
              status: {
                phase: "Pending",
                containerStatuses: [{ imageID: "app@sha256:abc", state: { waiting: { reason: "ContainerCreating" } } }],
              },
            },
            {
              metadata: { name: "crashing" },
              status: {
                phase: "Running",
                containerStatuses: [{ imageID: "app@sha256:abc", state: { waiting: { reason: "CrashLoopBackOff" } } }],
              },
            },
            {
              metadata: { name: "ready" },
              status: {
                phase: "Running",
                conditions: [{ type: "Ready", status: "True" }],
                containerStatuses: [{ imageID: "app@sha256:abc", state: { running: {} } }],
              },
            },
            {
              metadata: { name: "not-ready" },
              status: {
                phase: "Running",
                conditions: [{ type: "Ready", status: "False" }],
                containerStatuses: [{ imageID: "app@sha256:abc", state: { running: {} } }],
              },
            },
            {
              metadata: { name: "init-failed" },
              status: {
                phase: "Pending",
                initContainerStatuses: [
                  { imageID: "app@sha256:abc", state: { terminated: { reason: "Error", exitCode: 1 } } },
                ],
                containerStatuses: [{ imageID: "app@sha256:abc" }],
              },
            },
            {
              metadata: { name: "terminating", deletionTimestamp: "2026-01-01T00:00:00Z" },
              status: {
                phase: "Running",
                conditions: [{ type: "Ready", status: "True" }],
                containerStatuses: [{ imageID: "app@sha256:abc", state: { running: {} } }],
              },
            },
            {
              metadata: { name: "unknown" },
              status: { phase: "Unexpected", containerStatuses: [{ imageID: "app@sha256:abc" }] },
            },
          ]);
        }
        return jsonItems([]);
      },
      async () => {
        const ns = (await fetchOpenShiftInventory({ ...CFG, serverUrl: "https://example.com" }, "token")).data.get(SHA)
          ?.namespaces[0];
        expect(ns?.deployments.map(r => [r.name, r.status])).toEqual([
          ["degraded", "fail"],
          ["progressing", "running"],
          ["available", "pass"],
          ["stale", "running"],
          ["deadline", "fail"],
          ["scaled-zero", "pass"],
          ["paused-stale", "unknown"],
          ["unknown", "unknown"],
        ]);
        expect(ns?.pods.map(r => [r.name, r.status])).toEqual([
          ["starting", "running"],
          ["crashing", "fail"],
          ["ready", "pass"],
          ["not-ready", "running"],
          ["init-failed", "fail"],
          ["unknown", "unknown"],
        ]);
      },
    );
  });

  test("stops remaining namespaces after abort", async () => {
    const ctrl = new AbortController();
    await withMockFetch(
      url => {
        if (url.includes("/namespaces/first/")) ctrl.abort();
        if (ctrl.signal.aborted) throw new DOMException("The operation was aborted.", "AbortError");
        return jsonItems([]);
      },
      async urls => {
        await expect(
          fetchOpenShiftInventory({ ...CFG, namespaces: ["first", "second"] }, "token", ctrl.signal),
        ).rejects.toThrow();
        expect(urls.some(url => url.includes("/namespaces/second/"))).toBe(false);
      },
    );
  });
});

describe("buildOpenShiftGraphBadges", () => {
  const badgeFor = (...statuses: OpenShiftResource["status"][]) =>
    buildOpenShiftGraphBadges(
      buildOpenShiftCommitMap(
        statuses.map((status, i) => res({ id: `resource-${i}`, name: `resource-${i}`, status, commitSha: SHA })),
      ),
    ).get(SHA);

  test.each<[string, OpenShiftResource["status"][], "pass" | "fail" | "running" | "unknown"]>([
    ["fail when any matched resource fails", ["pass", "running", "fail"], "fail"],
    ["running when no resource fails and one is running", ["pass", "running"], "running"],
    ["unknown before pass", ["pass", "unknown"], "unknown"],
  ])("uses %s", (_label, statuses, expected) => {
    expect(badgeFor(...statuses)?.badge).toBe(expected);
  });

  test("uses pass only when every resource passes", () => {
    const badge = badgeFor("pass", "pass");
    expect(badge?.badge).toBe("pass");
    expect(badge?.resourceCount).toBe(2);
  });

  test("does not treat an empty commit as pass", () => {
    expect(buildOpenShiftGraphBadges(new Map([[SHA, { sha: SHA, namespaces: [], liveFetched: true }]])).has(SHA)).toBe(
      false,
    );
  });

  test("a cancelled Build is neutral: a grey chip, not a failure", () => {
    const badge = buildOpenShiftGraphBadges(
      buildOpenShiftCommitMap([
        res({ id: "build-1", name: "build-1", kind: "Build", status: "cancelled", commitSha: SHA }),
        res({ id: "build-2", name: "build-2", kind: "Build", status: "pass", commitSha: SHA }),
      ]),
    ).get(SHA);
    expect(badge?.lanes?.live).toEqual({ passCount: 1, failCount: 0, runningCount: 0, unknownCount: 1 });
    expect(badge?.badge).toBe("unknown");
  });

  test("Resources counts what the cluster lists now, finished builds too; what only the cache has apart", () => {
    const badge = buildOpenShiftGraphBadges(
      buildOpenShiftCommitMap([
        res({ id: "pod-1", name: "pod-1", kind: "Pod", status: "pass", commitSha: SHA }),
        res({ id: "build-1", name: "build-1", kind: "Build", status: "fail", commitSha: SHA }),
        res({ id: "build-2", name: "build-2", kind: "Build", status: "running", commitSha: SHA }),
        res({ id: "build-0", name: "build-0", kind: "Build", status: "pass", commitSha: SHA, cacheOnly: true }),
      ]),
    ).get(SHA);
    expect(badge?.lanes?.live).toEqual({ passCount: 1, failCount: 1, runningCount: 1, unknownCount: 0 });
    expect(openShiftBadgeCounts(badge).cached).toBe(1);
  });

  test("Events counts the warnings the cluster still reports; the rest apart, also when only they are left", () => {
    const warning = {
      id: "event-1",
      namespace: "ns",
      kind: "Pod" as const,
      name: "gone-pod",
      reason: "BackOff",
      message: "Back-off restarting failed container",
      count: 3,
      firstSeen: null,
      lastSeen: null,
    };
    const withResources = buildOpenShiftCommitMap([res({ id: "pod-1", name: "pod-1", commitSha: SHA })]);
    const quiet = buildOpenShiftGraphBadges(withResources).get(SHA);
    expect(openShiftBadgeCounts(quiet).warnings).toBeUndefined();
    expect(openShiftBadgeCounts(quiet).cachedEvents).toBeUndefined();
    const commit = withResources.get(SHA) as OpenShiftCommitData;
    const three = [warning, { ...warning, id: "event-2", count: 40 }, { ...warning, id: "event-3" }];
    const warned = buildOpenShiftGraphBadges(
      new Map([[SHA, { ...commit, warnings: three }]]),
      (_sha, e) => e.id === "event-3",
    ).get(SHA);
    expect(openShiftBadgeCounts(warned)).toMatchObject({ warnings: 2, cachedEvents: 1 });
    const left = buildOpenShiftGraphBadges(
      new Map([[SHA, { sha: SHA, namespaces: [], liveFetched: true, warnings: [warning] }]]),
      () => true,
    ).get(SHA);
    expect(left?.resourceCount).toBe(0);
    expect(openShiftBadgeCounts(left)).toMatchObject({ cachedEvents: 1 });
    const normal = [
      { ...warning, id: "pulled", reason: "Pulled" },
      { ...warning, id: "started", reason: "Started" },
      { ...warning, id: "killing", reason: "Killing" },
    ];
    const live = buildOpenShiftGraphBadges(
      new Map([[SHA, { ...commit, normalEvents: normal }]]),
      () => false,
      (_sha, e) => e.id === "killing",
    ).get(SHA);
    expect(openShiftBadgeCounts(live)).toMatchObject({ normal: 2, cachedEvents: 1 });
    expect(openShiftBadgeCounts(live).warnings).toBeUndefined();
  });
});

describe("commit identity", () => {
  test.each([
    [
      "prefers label over annotation",
      { metadata: { labels: { "dev/commit-sha": "b".repeat(40) }, annotations: { "dev/commit-sha": "a".repeat(40) } } },
      "b".repeat(40),
    ],
    ["falls back to annotation when label is missing", { metadata: { annotations: { "dev/commit-sha": SHA } } }, SHA],
    [
      "reads oc annotate istag from tag.annotations",
      {
        metadata: { name: "app:stage-internal" },
        tag: { annotations: { "dev/commit-sha": SHA } },
        image: { dockerImageReference: "app@sha256:abc" },
      },
      SHA,
    ],
  ])("%s", (_label, item, expected) => {
    expect(commitShaFromItem(item, "dev/commit-sha")).toBe(expected);
  });

  test("builds an in-set label selector", () => {
    expect(commitLabelSelector("dev/commit-sha", [SHA, SHA.toUpperCase()])).toBe(
      `labelSelector=${encodeURIComponent(`dev/commit-sha in (${SHA})`)}`,
    );
    expect(commitLabelSelector("dev/commit-sha", [])).toBeNull();
  });
});

describe("fetchOpenShiftInventory modes", () => {
  test.each([
    ["builds", ["/builds"], ["/pods"]],
    ["seeds", ["/builds", "/imagestreamtags"], ["/pods"]],
    ["live", ["/pods"], ["/builds", "/imagestreamtags"]],
  ] as const)("%s mode lists only its kinds", async (mode, included, excluded) => {
    await withMockFetch(
      () => jsonItems([]),
      async urls => {
        await fetchOpenShiftInventory(CFG, "token", undefined, mode);
        for (const path of included) expect(urls.some(url => url.includes(path))).toBe(true);
        for (const path of excluded) expect(urls.some(url => url.includes(path))).toBe(false);
      },
    );
  });

  test("seeds with commit SHAs query Builds by label and fall back when empty", async () => {
    await withMockFetch(
      () => jsonItems([]),
      async urls => {
        await fetchOpenShiftInventory(CFG, "token", undefined, "seeds", { commitShas: [SHA] });
        const buildUrls = urls.filter(url => url.includes("/builds"));
        expect(buildUrls.some(url => url.includes("labelSelector="))).toBe(true);
        expect(buildUrls.some(url => !url.includes("labelSelector="))).toBe(true);
      },
    );
  });

  test("a namespace with labelled builds beside builds with only the annotation lists both, each once", async () => {
    const OTHER = "b".repeat(40);
    const labelled = { metadata: { name: "ok", labels: { "dev/commit-sha": SHA } }, status: { phase: "Complete" } };
    const annotated = {
      metadata: { name: "broken", annotations: { "dev/commit-sha": OTHER } },
      status: { phase: "Failed" },
    };
    const list = (withAnnotated: boolean) => () =>
      withMockFetch(
        url =>
          !url.includes("/builds")
            ? jsonItems([])
            : url.includes("labelSelector=")
              ? jsonItems([labelled])
              : jsonItems([labelled, ...(withAnnotated ? [annotated] : [])]),
        async urls => {
          const listed = await fetchOpenShiftResources(
            { ...CFG, serverUrl: `https://${withAnnotated ? "mixed" : "labelled"}.example.com` },
            "token",
            undefined,
            "builds",
            { commitShas: [SHA, OTHER] },
          );
          return {
            names: listed.resources.map(r => r.name).sort(),
            fullLists: urls.filter(u => u.includes("/builds") && !u.includes("labelSelector=")).length,
          };
        },
      );
    const mixed = list(true);
    expect(await mixed()).toEqual({ names: ["broken", "ok"], fullLists: 1 });
    expect(await mixed()).toEqual({ names: ["broken", "ok"], fullLists: 1 });
    const labelsOnly = list(false);
    expect(await labelsOnly()).toEqual({ names: ["ok"], fullLists: 1 });
    expect(await labelsOnly()).toEqual({ names: ["ok"], fullLists: 0 });
  });

  test("live with labeled Deployments lists only matching Pods", async () => {
    await withMockFetch(
      url =>
        url.includes("/deployments") && url.includes("labelSelector=")
          ? jsonItems([
              {
                metadata: { name: "app", labels: { "dev/commit-sha": SHA } },
                spec: {
                  selector: { matchLabels: { app: "e-scrap" } },
                  template: { spec: { containers: [{ image: "app@sha256:abc" }] } },
                },
                status: { replicas: 1, updatedReplicas: 1, availableReplicas: 1, unavailableReplicas: 0 },
              },
            ])
          : jsonItems([]),
      async urls => {
        await fetchOpenShiftInventory(CFG, "token", undefined, "live", { commitShas: [SHA] });
        expect(urls.some(u => u.includes("/deployments") && u.includes("labelSelector="))).toBe(true);
        expect(urls.some(u => u.includes("/pods") && u.includes("labelSelector="))).toBe(true);
        expect(urls.some(u => u.includes("/replicasets"))).toBe(false);
      },
    );
  });

  test("stops after an expired token and keeps the auth banner", async () => {
    await withMockFetch(
      () => new Response("nope", { status: 401 }),
      async () => {
        const result = await fetchOpenShiftInventory({ ...CFG, namespaces: ["one", "two"] }, "token");
        expect(result.error).toBe(OPENSHIFT_BANNER.tokenExpired);
        expect(result.successfulRequests).toBe(0);
      },
    );
  });
});

describe("failing status", () => {
  const pod = (status: Record<string, unknown>) => ({
    kind: "Pod",
    metadata: { name: "api-7f9c", namespace: "dev" },
    status,
  });
  const dep = (status: Record<string, unknown>, replicas = 3) => ({
    kind: "Deployment",
    metadata: { name: "api", namespace: "dev", generation: 2 },
    spec: { replicas },
    status: { observedGeneration: 2, ...status },
  });

  test.each([
    [
      "Pod crash loop",
      pod({
        phase: "Running",
        containerStatuses: [
          {
            restartCount: 14,
            state: { waiting: { reason: "CrashLoopBackOff" } },
            lastState: { terminated: { reason: "Error", exitCode: 1 } },
          },
        ],
      }),
      "fail",
    ],
    [
      "Pod OOMKilled",
      pod({
        phase: "Running",
        containerStatuses: [{ restartCount: 0, state: { terminated: { reason: "OOMKilled", exitCode: 137 } } }],
      }),
      "fail",
    ],
    [
      "Pod ImagePullBackOff",
      pod({ phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ImagePullBackOff" } } }] }),
      "fail",
    ],
    ["Pod Evicted", pod({ phase: "Failed", reason: "Evicted" }), "fail"],
    [
      "Deployment ProgressDeadlineExceeded",
      dep({
        readyReplicas: 1,
        conditions: [{ type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded" }],
      }),
      "fail",
    ],
    [
      "Deployment ReplicaFailure",
      dep({ conditions: [{ type: "ReplicaFailure", status: "True", reason: "FailedCreate" }] }, 2),
      "fail",
    ],
    ["ready Pod", pod({ phase: "Running", conditions: [{ type: "Ready", status: "True" }] }), "pass"],
    [
      "starting Pod",
      pod({ phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ContainerCreating" } } }] }),
      "running",
    ],
  ] as const)("%s → %s", (_label, obj, expected) => {
    expect(resourceFromWatchObject(obj, "dev/commit-sha")?.status).toBe(expected);
  });
});

describe("fetchOpenShiftEvents", () => {
  const pod = res({ id: "Pod:dev:api-7f9c", namespace: "dev", name: "api-7f9c", status: "fail" });

  test("lists the events about the resource, by kind and name, newest first", async () => {
    const items = [
      {
        type: "Normal",
        reason: "Scheduled",
        message: "Successfully assigned",
        count: 1,
        lastTimestamp: "2026-01-01T00:00:00Z",
      },
      {
        metadata: { uid: "event-backoff" },
        type: "Warning",
        reason: "BackOff",
        message: "Back-off restarting",
        count: 31,
        lastTimestamp: "2026-01-01T00:10:00Z",
      },
      {
        type: "Warning",
        reason: "Unhealthy",
        message: "Readiness probe failed",
        series: { count: 6, lastObservedTime: "2026-01-01T00:05:00Z" },
        eventTime: "2026-01-01T00:01:00Z",
      },
    ];
    await withMockFetch(
      () => jsonItems(items),
      async urls => {
        const events = await fetchOpenShiftEvents("https://api.example.com:6443", "token", pod);
        expect(urls[0]).toBe(
          `https://api.example.com:6443/api/v1/namespaces/dev/events?fieldSelector=${encodeURIComponent("involvedObject.kind=Pod,involvedObject.name=api-7f9c")}`,
        );
        expect(events[0]?.id).toBe("event-backoff");
        expect(events.map(e => [e.reason, e.count, e.lastSeen])).toEqual([
          ["BackOff", 31, "2026-01-01T00:10:00Z"],
          ["Unhealthy", 6, "2026-01-01T00:05:00Z"],
          ["Scheduled", 1, "2026-01-01T00:00:00Z"],
        ]);
      },
    );
  });

  test("a resource with a uid asks for its own events: not those of one recreated under its name", async () => {
    await withMockFetch(
      () => jsonItems([]),
      async urls => {
        await fetchOpenShiftEvents("https://api.example.com:6443", "token", { ...pod, uid: "pod-uid" });
        expect(urls[0]).toBe(
          `https://api.example.com:6443/api/v1/namespaces/dev/events?fieldSelector=${encodeURIComponent("involvedObject.kind=Pod,involvedObject.name=api-7f9c,involvedObject.uid=pod-uid")}`,
        );
      },
    );
  });

  test("a missing events permission says which permission", async () => {
    await withMockFetch(
      () => new Response("forbidden", { status: 403 }),
      async () => {
        await expect(fetchOpenShiftEvents("https://api.example.com:6443", "token", pod)).rejects.toThrow(
          "No permission to list events",
        );
      },
    );
  });
});

describe("fetchOpenShiftWarnings", () => {
  const config = { serverUrl: "https://api.example.com:6443", namespaces: ["dev", "prod"], commitShaAnnotation: "x" };

  test("lists each namespace's warnings: what they are about, how often and when", async () => {
    const items = [
      {
        metadata: { uid: "event-1", creationTimestamp: "2026-01-01T00:00:00Z" },
        type: "Warning",
        reason: "BackOff",
        message: "Back-off restarting\n failed container",
        count: 31,
        firstTimestamp: "2026-01-01T00:01:00Z",
        lastTimestamp: "2026-01-01T00:10:00Z",
        involvedObject: { kind: "Pod", name: "api-7f9c", uid: "pod-uid", namespace: "dev" },
      },
      {
        metadata: { uid: "event-2" },
        type: "Warning",
        reason: "FailedCreate",
        note: "Error creating: pods is forbidden",
        series: { count: 6, lastObservedTime: "2026-01-01T00:05:00Z" },
        eventTime: "2026-01-01T00:02:00Z",
        regarding: { kind: "ReplicaSet", name: "api-7f9c", uid: "rs-uid" },
      },
      {
        metadata: { uid: "event-3" },
        type: "Normal",
        reason: "Pulled",
        message: "Container image already present on machine",
        count: 2,
        lastTimestamp: "2026-01-01T00:09:00Z",
        involvedObject: { kind: "Pod", name: "api-7f9c", uid: "pod-uid", namespace: "dev" },
      },
    ];
    await withMockFetch(
      (_, url) => jsonItems(url.pathname.includes("/dev/") ? items : []),
      async urls => {
        const result = await fetchOpenShiftWarnings(config, "token");
        expect(urls.map(u => decodeURIComponent(u))).toEqual([
          "https://api.example.com:6443/api/v1/namespaces/dev/events",
          "https://api.example.com:6443/api/v1/namespaces/prod/events",
        ]);
        expect(result.denied).toEqual([]);
        expect(result.normal?.map(e => [e.id, e.reason, e.name])).toEqual([["event-3", "Pulled", "api-7f9c"]]);
        expect(result.warnings).toEqual([
          {
            id: "event-1",
            namespace: "dev",
            kind: "Pod",
            name: "api-7f9c",
            uid: "pod-uid",
            reason: "BackOff",
            message: "Back-off restarting failed container",
            count: 31,
            firstSeen: "2026-01-01T00:01:00Z",
            lastSeen: "2026-01-01T00:10:00Z",
          },
          {
            id: "event-2",
            namespace: "dev",
            kind: "ReplicaSet",
            name: "api-7f9c",
            uid: "rs-uid",
            reason: "FailedCreate",
            message: "Error creating: pods is forbidden",
            count: 6,
            firstSeen: "2026-01-01T00:02:00Z",
            lastSeen: "2026-01-01T00:05:00Z",
          },
        ]);
      },
    );
  });

  test("a namespace whose events the token may not list is named, the others still answer", async () => {
    await withMockFetch(
      (_, url) => (url.pathname.includes("/prod/") ? new Response("forbidden", { status: 403 }) : jsonItems([])),
      async () => {
        expect(await fetchOpenShiftWarnings(config, "token")).toEqual({
          warnings: [],
          normal: [],
          denied: ["prod"],
          failed: [],
        });
      },
    );
  });

  test("an expired token stops at the first namespace", async () => {
    await withMockFetch(
      () => new Response("unauthorized", { status: 401 }),
      async urls => {
        expect((await fetchOpenShiftWarnings(config, "token")).failure).toBe("auth");
        expect(urls).toHaveLength(1);
      },
    );
  });
});

describe("buildOpenShiftNamespaceMarkers", () => {
  const workload = (
    kind: "Deployment" | "DeploymentConfig",
    namespace: string,
    name: string,
    commitSha: string | undefined,
    status: OpenShiftResource["status"],
  ) => res({ id: `${kind}:${namespace}:${name}`, kind, namespace, name, status, commitSha });

  test("each namespace marks the commits its workloads run, in the configured namespace order", () => {
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    const markers = buildOpenShiftNamespaceMarkers(
      [
        workload("Deployment", "test", "api", a, "running"),
        workload("Deployment", "dev", "api", a, "pass"),
        workload("DeploymentConfig", "dev", "worker", a, "pass"),
        workload("Deployment", "prod", "api", b.toUpperCase(), "pass"),
        workload("Deployment", "dev", "web", undefined, "pass"),
        res({ id: "Pod:dev:api-1", namespace: "dev", name: "api-1", status: "fail", commitSha: b }),
      ],
      ["dev", "test", "prod"],
    );
    expect(markers.get(a)).toEqual([
      { namespace: "dev", state: "live" },
      { namespace: "test", state: "rolling" },
    ]);
    expect(markers.get(b)).toEqual([{ namespace: "prod", state: "live" }]);
  });

  test("a failing workload wins over a rolling one, which wins over a live one, per namespace", () => {
    const a = "a".repeat(40);
    const markers = buildOpenShiftNamespaceMarkers(
      [
        workload("Deployment", "dev", "api", a, "pass"),
        workload("Deployment", "dev", "worker", a, "running"),
        workload("Deployment", "test", "api", a, "running"),
        workload("Deployment", "test", "worker", a, "fail"),
      ],
      ["dev", "test"],
    );
    expect(markers.get(a)).toEqual([
      { namespace: "dev", state: "rolling" },
      { namespace: "test", state: "fail" },
    ]);
  });

  test("a Deployment scaled to 0 runs nothing, so it marks no namespace", () => {
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    const markers = buildOpenShiftNamespaceMarkers(
      [
        { ...workload("Deployment", "test", "batch", a, "pass"), scaledToZero: true },
        { ...workload("DeploymentConfig", "test", "worker", b, "running"), scaledToZero: true },
        workload("Deployment", "dev", "batch", a, "pass"),
      ],
      ["dev", "test"],
    );
    expect(markers.get(a)).toEqual([{ namespace: "dev", state: "live" }]);
    expect(markers.has(b)).toBe(false);
  });

  test("Deployments and DeploymentConfigs with 0 replicas are scaled to 0", () => {
    const w = (kind: string, spec: Record<string, unknown>) =>
      resourceFromWatchObject(
        { kind, metadata: { name: "batch", namespace: "test" }, spec, status: { observedGeneration: 1 } },
        "dev/commit-sha",
      );
    expect(w("Deployment", { replicas: 0 })?.scaledToZero).toBe(true);
    expect(w("DeploymentConfig", { replicas: 0 })?.scaledToZero).toBe(true);
    expect(w("Deployment", { replicas: 2 })?.scaledToZero).toBeUndefined();
    expect(w("Deployment", {})?.scaledToZero).toBeUndefined();
  });
});
