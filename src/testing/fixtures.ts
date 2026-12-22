import type { LifecycleEnvironment } from "../core/fetch-lifecycle";
import { buildGraph } from "../core/git/graph";
import type { Commit, CommitDetail, FileChange, GraphRow } from "../core/git/types";
import type { GitHubJob, GitHubWorkflowRun } from "../core/github/types";
import type { JenkinsJob, JenkinsRun } from "../core/jenkins/types";
import type { OpenShiftCommitData, OpenShiftNamespaceData, OpenShiftResource } from "../core/openshift/types";
import type { GraphBadge, ProviderDetailView } from "../core/provider-model";
import type { ProviderStatus } from "../core/provider-status";
import type { SnykFinding, SnykScanResult } from "../core/snyk/types";
import type { DetailNavRef } from "../tui/types/detail-nav-ref";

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

export interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export const makeGraphChain = (hashes: string[], firstRefs: Commit["refs"] = []): GraphRow[] =>
  buildGraph(
    hashes.map((hash, i) =>
      makeCommit({ hash, parents: hashes[i + 1] ? [hashes[i + 1]] : [], refs: i === 0 ? firstRefs : [] }),
    ),
  );

export function makeServiceHarness<E>(view: ProviderDetailView, rows: GraphRow[]) {
  const app = {
    repoPath: "/repo",
    /** The view shown: a test that leaves the provider's view sets another and calls `onViewChange`. */
    view: view as string,
    rows,
    status: { kind: "idle" } as ProviderStatus,
    badges: new Map<string, GraphBadge>(),
  };
  const saved = new Map<string, E>();
  const appPort = {
    repoPath: () => app.repoPath,
    graphRows: () => app.rows,
    badges: () => app.badges,
    status: () => app.status,
    setStatus: (status: ProviderStatus) => {
      app.status = status;
    },
    setBadges: (badges: Map<string, GraphBadge>) => {
      app.badges = badges;
    },
    noteSuccess: () => {},
    suspended: () => false,
    view: () => app.view,
  };
  const lifecycleHost: LifecycleEnvironment = {
    view: () => app.view,
    repoPath: () => app.repoPath,
    graphRows: () => app.rows,
    autoRefreshInterval: () => 0,
    suspended: () => false,
    untracked: fn => fn(),
    onReset: () => {},
    onActiveFetches: () => {},
  };
  const cacheBase = {
    read: async (_repo: string, sha: string) => saved.get(sha) ?? null,
    peekAll: async () => [...saved.values()],
    mergeMany: async <I>(
      _repo: string,
      items: readonly { sha: string; incoming: readonly I[] }[],
      merge: (sha: string, existing: E | null, incoming: I[]) => E,
    ) => {
      for (const item of items) saved.set(item.sha, merge(item.sha, saved.get(item.sha) ?? null, [...item.incoming]));
      return items.length;
    },
  };
  return { app, saved, appPort, lifecycleHost, cacheBase };
}
