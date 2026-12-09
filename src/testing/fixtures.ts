import type { Commit, CommitDetail, FileChange } from "../core/git/types";
import type { GitHubJob, GitHubWorkflowRun } from "../core/github/types";
import type { JenkinsJob, JenkinsRun } from "../core/jenkins/types";
import type { OpenShiftCommitData, OpenShiftNamespaceData, OpenShiftResource } from "../core/openshift/types";
import type { SnykFinding, SnykScanResult } from "../core/snyk/types";
import type { DetailNavRef } from "../tui/components/detail-types";

export const FIXTURE_SHA = "abc123456789";
export const FIXTURE_DATE = "2026-10-01T12:00:00Z";

export const makeFiles = (count: number, status: FileChange["status"] = "M"): FileChange[] =>
  Array.from({ length: count }, (_, i) => ({
    path: `file-${String(i + 1).padStart(3, "0")}.ts`,
    status,
    additions: 1,
    deletions: 0,
  }));

export const makeCommit = (overrides: Partial<Commit> = {}): Commit => {
  const hash = overrides.hash ?? FIXTURE_SHA;
  return {
    hash,
    shortHash: overrides.shortHash ?? hash.slice(0, 7),
    parents: [],
    subject: "Fixture commit",
    body: "",
    author: "Alice",
    authorEmail: "alice@example.com",
    authorDate: FIXTURE_DATE,
    committer: "Alice",
    committerEmail: "alice@example.com",
    commitDate: FIXTURE_DATE,
    refs: [],
    ...overrides,
  };
};

export const makeCommitDetail = (overrides: Partial<CommitDetail> & { fileCount?: number } = {}): CommitDetail => {
  const { fileCount, files, ...rest } = overrides;
  return {
    ...makeCommit(rest),
    files: files ?? (fileCount ? makeFiles(fileCount) : []),
  };
};

export const makeNavRef = (overrides: Partial<DetailNavRef> = {}): DetailNavRef => ({
  itemCount: 0,
  itemRefs: [],
  activateCurrentItem: () => false,
  lastJumpFrom: null,
  pendingJumpDirection: null,
  scrollToFile: () => {},
  ...overrides,
});

export const makeGitHubRun = (overrides: Partial<GitHubWorkflowRun> = {}): GitHubWorkflowRun => ({
  id: 1,
  name: "Workflow 1",
  status: "completed",
  conclusion: "success",
  headSha: FIXTURE_SHA,
  event: "push",
  runNumber: 1,
  startedAt: FIXTURE_DATE,
  updatedAt: FIXTURE_DATE,
  ...overrides,
});

export const makeGitHubJob = (overrides: Partial<GitHubJob> = {}): GitHubJob => ({
  id: 1,
  name: "GitHub job 1",
  status: "completed",
  conclusion: "success",
  startedAt: FIXTURE_DATE,
  completedAt: FIXTURE_DATE,
  steps: [],
  ...overrides,
});

export const makeJenkinsRun = (overrides: Partial<JenkinsRun> = {}): JenkinsRun => ({
  id: "1",
  name: "Build 1",
  status: "completed",
  conclusion: "success",
  headSha: FIXTURE_SHA,
  runNumber: 1,
  startedAt: FIXTURE_DATE,
  updatedAt: FIXTURE_DATE,
  url: "https://jenkins.invalid/build",
  jobLabel: "pipeline",
  jobUrl: "https://jenkins.invalid/job",
  ...overrides,
});

export const makeJenkinsJob = (overrides: Partial<JenkinsJob> = {}): JenkinsJob => ({
  id: "pipeline",
  name: "Pipeline",
  status: "completed",
  conclusion: "success",
  startedAt: FIXTURE_DATE,
  completedAt: FIXTURE_DATE,
  steps: [],
  ...overrides,
});

export const makeOpenShiftResource = (overrides: Partial<OpenShiftResource> = {}): OpenShiftResource => ({
  id: "pod",
  kind: "Pod",
  namespace: "team-a",
  name: "team-a-pod",
  status: "running",
  imageRefs: [],
  ...overrides,
});

export const makeOpenShiftData = (
  sha: string,
  resources: OpenShiftResource[],
  overrides: Partial<OpenShiftCommitData> = {},
): OpenShiftCommitData => {
  const byNs = new Map<string, OpenShiftNamespaceData>();
  for (const r of resources) {
    let ns = byNs.get(r.namespace);
    if (!ns) {
      ns = {
        namespace: r.namespace,
        deployments: [],
        deploymentConfigs: [],
        builds: [],
        pods: [],
        imageStreamTags: [],
      };
      byNs.set(r.namespace, ns);
    }
    if (r.kind === "Deployment") ns.deployments.push(r);
    else if (r.kind === "DeploymentConfig") ns.deploymentConfigs.push(r);
    else if (r.kind === "Build") ns.builds.push(r);
    else if (r.kind === "Pod") ns.pods.push(r);
    else if (r.kind === "ImageStreamTag") ns.imageStreamTags.push(r);
  }
  return { sha, liveFetched: true, namespaces: [...byNs.values()], ...overrides };
};

export const makeSnykFinding = (overrides: Partial<SnykFinding> = {}): SnykFinding => ({
  id: "finding",
  title: "Finding metadata",
  cves: ["CVE-2026-0100"],
  severity: "high",
  dependency: "fixture-package",
  installedVersion: "1.0.0",
  fixedVersion: "2.0.0",
  project: "fixture",
  fixedIn: [],
  exploit: null,
  cvssScore: null,
  targetFile: "package.json",
  ...overrides,
});

export const makeSnykDepProject = (
  packages: Array<{ id: string; name: string; version?: string | null }>,
  nodes: Array<{
    nodeId: string;
    pkgId: string;
    deps?: string[];
    scope?: "prod" | "dev" | "unknown";
    referenceNodeId?: string | null;
  }>,
  opts: {
    targetFile?: string;
    packageManager?: "bun" | "maven" | "npm" | "pnpm" | "yarn";
    graphTarget?: string;
    graphPm?: string;
  } = {},
): SnykScanResult["dependencyProjects"][number] => ({
  targetFile: opts.targetFile ?? "package.json",
  packageManager: opts.packageManager ?? "yarn",
  status: "scanned",
  reason: null,
  graphs: [
    {
      targetFile: opts.graphTarget ?? opts.targetFile ?? "package.json",
      packageManager: opts.graphPm ?? opts.packageManager ?? "yarn",
      rootNodeId: nodes[0]?.nodeId ?? "root",
      packages: packages.map(p => ({ version: "1.0.0", ...p })),
      nodes: nodes.map(n => ({ deps: [], scope: "prod", referenceNodeId: null, ...n })),
    },
  ],
});

export const makeSnykScan = (overrides: Partial<SnykScanResult> = {}): SnykScanResult => {
  const findings = overrides.findings ?? [makeSnykFinding()];
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) counts[f.severity]++;
  return {
    sha: FIXTURE_SHA,
    scannedAt: FIXTURE_DATE,
    includesDev: true,
    dependencyProjects: [],
    counts,
    findings,
    ...overrides,
  };
};
