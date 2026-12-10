import { openShiftStatusRows } from "./resources";
import type { OpenShiftCommitData, OpenShiftResource, OpenShiftStatusRow } from "./types";
import type { OpenShiftWarning } from "./warnings";

export interface OpenShiftFailure extends OpenShiftWarning {
  status: string;
}

export const isStatusProblem = (row: OpenShiftStatusRow) => !!row.reason && !/^(Pod)?Completed\b/.test(row.reason);
const isCondition = (row: OpenShiftStatusRow) => row.status.endsWith(" False");

function rowsOf(resource: OpenShiftResource): OpenShiftStatusRow[] {
  if (resource.status !== "fail") return [];
  const rows = (
    resource.kind === "Build" ? openShiftStatusRows("Build", resource.object) : (resource.statusRows ?? [])
  ).filter(isStatusProblem);
  if (resource.kind !== "Pod") return rows;
  // A Pod's conditions only when its containers say nothing (an evicted pod says it in its own reason).
  const direct = rows.filter(row => !isCondition(row));
  return direct.length > 0 ? direct : rows;
}

function failuresOf(resource: OpenShiftResource): OpenShiftFailure[] {
  return rowsOf(resource).map(row => ({
    id: `status:${resource.namespace}:${resource.kind}:${resource.name}:${row.status}:${row.reason}`,
    namespace: resource.namespace,
    kind: resource.kind,
    name: resource.name,
    ...(resource.uid ? { uid: resource.uid } : {}),
    // `Error · exit 1 · 61 restarts` is an Error: the rest varies, the reason groups.
    reason: row.reason.split(" · ")[0] ?? row.reason,
    message: row.message || row.reason,
    count: 1,
    firstSeen: null,
    lastSeen: null,
    status: row.status,
  }));
}

export function buildPodOf(
  build: OpenShiftResource,
  pods: readonly OpenShiftResource[],
): OpenShiftResource | undefined {
  return pods.find(
    pod =>
      pod.kind === "Pod" &&
      pod.namespace === build.namespace &&
      ((!!build.uid && (pod.ownerReferences ?? []).some(owner => owner.kind === "Build" && owner.uid === build.uid)) ||
        pod.labels?.["openshift.io/build.name"] === build.name),
  );
}

export function commitFailures(
  commit: OpenShiftCommitData,
  buildPods: readonly OpenShiftResource[] = [],
): OpenShiftFailure[] {
  return commit.namespaces.flatMap(ns =>
    [...ns.builds, ...ns.deployments, ...ns.deploymentConfigs, ...ns.pods].flatMap(resource => {
      const own = failuresOf(resource);
      if (resource.kind !== "Build" || resource.status !== "fail") return own;
      const pod = buildPodOf(resource, buildPods);
      return pod ? [...own, ...failuresOf(pod)] : own;
    }),
  );
}
