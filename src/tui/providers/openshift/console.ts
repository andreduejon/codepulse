import type { OpenShiftResource, OpenShiftResourceKind } from "../../../core/openshift/types";
import { isValidOpenShiftServerUrl } from "../../../core/openshift/validation";

const CONSOLE_KIND_PATH: Record<OpenShiftResourceKind, string> = {
  Build: "builds",
  Deployment: "deployments",
  DeploymentConfig: "deploymentconfigs",
  ImageStreamTag: "imagestreams",
  Pod: "pods",
  ReplicaSet: "replicasets",
  ReplicationController: "replicationcontrollers",
};

export function openShiftConsoleUrl(
  consoleUrl: string,
  target: Readonly<{ namespace: string; resource?: OpenShiftResource }>,
): string | null {
  if (!isValidOpenShiftServerUrl(consoleUrl)) return null;
  const base = consoleUrl.trim().replace(/\/+$/, "");
  const ns = encodeURIComponent(target.namespace);
  const resource = target.resource;
  if (!resource) return `${base}/k8s/cluster/projects/${ns}`;
  const name = resource.kind === "ImageStreamTag" ? (resource.name.split(":")[0] ?? resource.name) : resource.name;
  return `${base}/k8s/ns/${ns}/${CONSOLE_KIND_PATH[resource.kind]}/${encodeURIComponent(name)}`;
}
