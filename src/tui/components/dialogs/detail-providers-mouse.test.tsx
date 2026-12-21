import { expect, mock, spyOn, test } from "bun:test";
import { InputRenderable, type Renderable, TextAttributes } from "@opentui/core";
import { createSignal } from "solid-js";
import type { GitHubJob, GitHubWorkflowRun } from "../../../core/github/types";
import type { JenkinsJob, JenkinsRun } from "../../../core/jenkins/types";
import type { OpenShiftResource } from "../../../core/openshift/types";
import { SNYK_SCAN_COPY } from "../../../core/snyk/copies";
import type { SnykScanResult } from "../../../core/snyk/types";
import { assertHoverAndRightClick, assertSidebarReadOnly, mountDetail } from "../../../testing/detail-harness";
import {
  FIXTURE_DATE as date,
  makeCommitDetail,
  makeGitHubJob,
  makeGitHubRun,
  makeJenkinsJob,
  makeJenkinsRun,
  makeOpenShiftData,
  makeOpenShiftResource,
  makeSnykDepProject,
  makeSnykFinding,
  makeSnykScan,
  FIXTURE_SHA as sha,
} from "../../../testing/fixtures";
import { rgba, withSetup } from "../../../testing/ui-harness";
import { defaultProviderModules } from "../../context/provider-modules";
import type { ProviderStatus } from "../../context/state";
import * as clipboard from "../../hooks/use-clipboard";
import { providerDetails } from "../../providers/detail-entries";

const detail = makeCommitDetail({ subject: "Provider mouse fixture" });
const githubRuns: GitHubWorkflowRun[] = [1, 2].map(id => makeGitHubRun({ id, name: `Workflow ${id}`, runNumber: id }));
const githubJobs: GitHubJob[] = [1, 2].map(id =>
  makeGitHubJob({
    id,
    name: `GitHub job ${id}`,
    steps: [
      {
        name: "GitHub step",
        number: 1,
        status: "completed",
        conclusion: "success",
        startedAt: date,
        completedAt: date,
      },
    ],
  }),
);
const jenkinsRuns: JenkinsRun[] = [1, 2].map(id =>
  makeJenkinsRun({ id: String(id), name: `Build ${id}`, runNumber: id }),
);
const jenkinsStages = [1, 2].map(id => ({
  id: `stage-${id}`,
  name: `Jenkins stage ${id}`,
  status: "completed",
  conclusion: "success",
  startedAt: date,
  completedAt: date,
}));
const jenkinsPipeline: JenkinsJob = makeJenkinsJob({ steps: jenkinsStages });
const jenkinsJobs: JenkinsJob[] = [jenkinsPipeline];
const resources: OpenShiftResource[] = ["team-a", "team-b"].flatMap(namespace => [
  makeOpenShiftResource({ id: `${namespace}-pod`, namespace, name: `${namespace}-pod` }),
  makeOpenShiftResource({
    id: `${namespace}-tag-z`,
    kind: "ImageStreamTag",
    namespace,
    name: "app:z-tag",
    status: "pass",
  }),
  makeOpenShiftResource({
    id: `${namespace}-tag-a`,
    kind: "ImageStreamTag",
    namespace,
    name: "app:a-tag",
    status: "pass",
  }),
]);
const openshiftData = makeOpenShiftData(sha, resources);
const scan: SnykScanResult = makeSnykScan({
  findings: (["high", "medium"] as const).map(severity =>
    makeSnykFinding({
      id: `finding-${severity}`,
      title: `${severity} vulnerability metadata`,
      cves: [severity === "high" ? "CVE-2026-0001" : "CVE-2026-0002"],
      severity,
      dependency: `${severity}-package`,
    }),
  ),
});
type Provider = "github-actions" | "jenkins" | "openshift" | "snyk";

async function renderProvider(provider: Provider, compact = true, deferredJobs = false) {
  const [loading, setLoading] = createSignal(false);
  const [unavailable, setUnavailable] = createSignal(false);
  const [hasData, setHasData] = createSignal(true);
  const [snykScan, setSnykScan] = createSignal(scan);
  const [openshiftVersion, setOpenshiftVersion] = createSignal(0);
  const [openshiftEmpty, setOpenshiftEmpty] = createSignal(false);
  const openshiftSnapshot = () =>
    openshiftEmpty()
      ? { ...openshiftData, namespaces: openshiftData.namespaces.map(ns => ({ ...ns, pods: [], imageStreamTags: [] })) }
      : openshiftVersion() === 0
        ? openshiftData
        : { ...openshiftData, namespaces: openshiftData.namespaces.map(ns => ({ ...ns, pods: [...ns.pods] })) };
  let resolveJobs!: () => void;
  const pendingJobs = new Promise<void>(resolve => (resolveJobs = resolve));
  let resolveReload!: () => void;
  const pendingReload = new Promise<void>(resolve => (resolveReload = resolve));
  const [holdReload, setHoldReload] = createSignal(false);
  const reload = mock(async (_sha: string, _force?: boolean) => {
    if (holdReload()) await pendingReload;
  });
  const githubFetchJobs = mock(async (_run: GitHubWorkflowRun, _signal?: AbortSignal) => {
    if (deferredJobs) await pendingJobs;
    return { jobs: githubJobs, error: null };
  });
  const jenkinsFetchJobs = mock(async (_run: JenkinsRun, _signal?: AbortSignal) => {
    if (deferredJobs) await pendingJobs;
    return { jobs: jenkinsJobs, error: null };
  });
  const openGithub = mock((_job: GitHubJob, _run: GitHubWorkflowRun, _jobs?: GitHubJob[]) => {});
  const openJenkins = mock((_run: JenkinsRun, _pipeline: JenkinsJob, _entry: number) => {});
  const openResource = mock((_resource: OpenShiftResource) => {});
  const scanCommit = mock(async (_sha: string, _force?: boolean) => scan);
  const status = (): ProviderStatus =>
    unavailable()
      ? { kind: "unavailable", message: "fixture unavailable" }
      : loading()
        ? { kind: "loading" }
        : { kind: "idle" };

  const d = await mountDetail({
    commits: [detail],
    detail,
    compact,
    height: 40,
    panelHeight: 32,
    init: app => {
      app.actions.setActiveProviderView(provider);
      app.actions.setDetailActiveTab(provider);
    },
    providers: providerDetails(defaultProviderModules(), {
      "github-actions": {
        getCommitData: () => (hasData() ? { sha, runs: githubRuns } : null),
        fetchJobsForRun: githubFetchJobs,
        fetchCommitData: reload,
        get status() {
          return status();
        },
        onOpenJobLog: openGithub,
      },
      jenkins: {
        getCommitData: () => (hasData() ? { sha, runs: jenkinsRuns, resolved: true } : null),
        fetchJobsForRun: jenkinsFetchJobs,
        fetchCommitData: reload,
        get status() {
          return status();
        },
        onOpenBuild: openJenkins,
      },
      openshift: {
        getCommitData: () => (hasData() ? openshiftSnapshot() : null),
        fetchCommitData: reload,
        isLoading: loading,
        liveAge: () => "live fixture",
        get status() {
          return status();
        },
        onOpenResource: openResource,
      },
      snyk: {
        getCommitData: () => (hasData() ? snykScan() : null),
        scanCommit,
        isScanning: loading,
        get status() {
          return status();
        },
      },
    }),
    onDispose: () => {
      resolveJobs();
      resolveReload();
    },
  });
  return {
    ...d,
    reload,
    githubFetchJobs,
    jenkinsFetchJobs,
    openGithub,
    openJenkins,
    openResource,
    scanCommit,
    setLoading,
    setUnavailable,
    setHasData,
    setSnykScan,
    bumpOpenShift: () => setOpenshiftVersion(version => version + 1),
    setOpenshiftEmpty,
    setHoldReload,
    resolveJobs,
    resolveReload,
  };
}

for (const provider of ["github-actions", "jenkins"] as const) {
  test(`${provider} compact run/job/reload actions use current flat indices and cached jobs`, async () => {
    await withSetup(await renderProvider(provider), async d => {
      const github = provider === "github-actions";
      const runs = github ? githubRuns : jenkinsRuns;
      const rowNames = github ? githubJobs.map(job => job.name) : jenkinsStages.map(stage => stage.name);
      const fetchJobs = github ? d.githubFetchJobs : d.jenkinsFetchJobs;
      const open = github ? d.openGithub : d.openJenkins;
      const opened = (index: number) =>
        github ? [githubJobs[index], runs[0], githubJobs] : [runs[0], jenkinsPipeline, index + 1];

      expect(d.frame()).toContain("Details");
      expect(d.navRef.itemCount).toBe(3);
      await assertHoverAndRightClick(d, runs[0].name);
      expect(fetchJobs).not.toHaveBeenCalled();
      await d.click(runs[0].name);
      expect(fetchJobs).toHaveBeenLastCalledWith(runs[0], expect.any(AbortSignal));
      expect(d.navRef.itemCount).toBe(5);
      expect(d.state.detailCursorIndex()).toBe(2);
      d.actions.setDetailCursorIndex(1);
      await d.flush();
      await assertHoverAndRightClick(d, rowNames[1]);
      expect(open).not.toHaveBeenCalled();
      await d.click(rowNames[1]);
      expect(d.state.detailCursorIndex()).toBe(3);
      expect(d.state.detailCursorAction()).toBe("view log");
      expect(open).toHaveBeenLastCalledWith(...opened(1));
      expect(d.navRef.itemRefs[3] === d.text(rowNames[1]).parent?.parent).toBe(true);
      await d.key("RETURN");
      expect(open).toHaveBeenCalledTimes(2);
      await d.click("enter view log");
      expect(open).toHaveBeenCalledTimes(3);
      await d.click(runs[1].name);
      expect(d.navRef.itemCount).toBe(7);
      await d.click(runs[0].name);
      expect(d.navRef.itemCount).toBe(5);
      expect(d.state.detailCursorIndex()).toBe(1);
      await d.click(runs[1].name);
      expect(d.state.detailCursorIndex()).toBe(2);
      expect(d.navRef.itemCount).toBe(3);
      await d.click(runs[0].name);
      expect(fetchJobs).toHaveBeenCalledTimes(2);
      await d.click(rowNames[0]);
      expect(open).toHaveBeenLastCalledWith(...opened(0));
      await assertHoverAndRightClick(d, "Reload commit");
      expect(d.reload).not.toHaveBeenCalled();
      d.setHoldReload(true);
      await d.click("Reload commit");
      expect(d.reload).toHaveBeenLastCalledWith(sha, true);
      expect(d.state.detailCursorIndex()).toBe(0);
      expect(d.state.detailCursorAction()).toBeNull();
      await d.click("Reload commit");
      expect(d.reload).toHaveBeenCalledTimes(1);
      d.resolveReload();
      await d.flush();
      expect(d.state.detailCursorAction()).toBe("reload");
      expect(d.cellOf("Reload commit")?.bg).toEqual(rgba(d.theme.backgroundElementActive));
      expect(d.renderer.getSelection()).toBeNull();
    });
  });

  test(`${provider} loading and unavailable reload guards, asynchronous job loading`, async () => {
    await withSetup(await renderProvider(provider, true, true), async d => {
      const runs = provider === "github-actions" ? githubRuns : jenkinsRuns;
      const fetchJobs = provider === "github-actions" ? d.githubFetchJobs : d.jenkinsFetchJobs;
      d.setLoading(true);
      await d.flush();
      expect(d.frame()).toContain(provider === "jenkins" ? "fetching builds…" : "fetching runs…");
      await d.click("Reload commit");
      expect(d.reload).not.toHaveBeenCalled();
      d.setLoading(false);
      d.setUnavailable(true);
      await d.flush();
      await d.click("Reload commit");
      expect(d.reload).not.toHaveBeenCalled();
      d.setUnavailable(false);
      await d.click(runs[0].name);
      expect(d.frame()).toContain(provider === "jenkins" ? "fetching stages…" : "fetching jobs…");
      expect(d.navRef.itemCount).toBe(3);
      expect(fetchJobs).toHaveBeenCalledTimes(1);
      d.resolveJobs();
      await d.flush();
      expect(d.navRef.itemCount).toBe(5);
      expect(d.state.detailCursorIndex()).toBe(2);
      d.setHasData(false);
      await d.flush();
      await d.click("Load commit");
      expect(d.reload).toHaveBeenLastCalledWith(sha, true);
    });
  });
}

test("OpenShift namespace/resource/reload routing follows grouped and sorted resource indices", async () => {
  await withSetup(await renderProvider("openshift"), async d => {
    expect(d.reload).not.toHaveBeenCalled();
    expect(d.navRef.itemCount).toBe(9);
    await assertHoverAndRightClick(d, "team-a-pod");
    expect(d.openResource).not.toHaveBeenCalled();
    await d.click("team-a-pod");
    expect(d.state.detailCursorIndex()).toBe(2);
    expect(d.openResource).toHaveBeenLastCalledWith(resources[0]);
    await d.click("a-tag");
    expect(d.state.detailCursorIndex()).toBe(3);
    expect(d.openResource).toHaveBeenLastCalledWith(resources[2]);
    expect(d.navRef.itemRefs[3] === d.text("a-tag").parent?.parent).toBe(true);
    await d.click("team-a");
    expect(d.navRef.itemCount).toBe(6);
    expect(d.state.detailCursorIndex()).toBe(1);
    expect(d.state.detailCursorAction()).toBe("expand");
    await assertHoverAndRightClick(d, "team-b");
    await d.click("team-b-pod");
    expect(d.state.detailCursorIndex()).toBe(3);
    expect(d.openResource).toHaveBeenLastCalledWith(resources[3]);
    await d.click("team-b");
    expect(d.navRef.itemCount).toBe(3);
    await d.click("team-a");
    await d.click("z-tag");
    expect(d.state.detailCursorIndex()).toBe(4);
    expect(d.openResource).toHaveBeenLastCalledWith(resources[1]);
    await assertHoverAndRightClick(d, "Reload commit");
    await d.click("Reload commit");
    expect(d.reload).toHaveBeenLastCalledWith(sha, true);
    d.setLoading(true);
    await d.flush();
    await d.click("Reload commit");
    expect(d.reload).toHaveBeenCalledTimes(1);
    d.setLoading(false);
    d.setUnavailable(true);
    await d.flush();
    const cursor = d.state.detailCursorIndex();
    await d.click("Reload commit");
    expect(d.state.detailCursorIndex()).toBe(cursor);
    expect(d.reload).toHaveBeenCalledTimes(1);
    await d.click("team-a-pod");
    expect(d.state.detailCursorIndex()).toBe(1);
    expect(d.openResource).toHaveBeenLastCalledWith(resources[0]);
  });
});

test("OpenShift live updates keep collapsed namespaces collapsed and the cursor on the same row", async () => {
  await withSetup(await renderProvider("openshift"), async d => {
    await d.click("team-a");
    expect(d.state.detailCursorAction()).toBe("expand");
    await d.click("team-b-pod");
    const cursor = d.state.detailCursorIndex();
    const count = d.navRef.itemCount;
    d.bumpOpenShift();
    await d.flush();
    expect(d.navRef.itemCount).toBe(count);
    expect(d.frame()).not.toContain("team-a-pod");
    expect(d.state.detailCursorIndex()).toBe(cursor);
    expect(d.state.detailCursorAction()).toBe("open");
  });
});

for (const [provider, label] of [
  ["github-actions", "Reload commit"],
  ["jenkins", "Reload commit"],
  ["openshift", "Reload commit"],
  ["snyk", "Rescan commit"],
] as const) {
  test(`${provider}: an unavailable provider mutes its action row and leaves it out of the cursor order`, async () => {
    await withSetup(await renderProvider(provider), async d => {
      const count = d.navRef.itemCount;
      d.setUnavailable(true);
      await d.flush();
      expect(d.navRef.itemCount).toBe(count - 1);
      expect(d.cellOf(label)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      if (d.state.detailCursorIndex() !== 0) d.actions.setDetailCursorIndex(0);
      await d.flush();
      expect(d.state.detailCursorAction()).not.toMatch(/^(re)?(load|scan)$/);
      await d.click(label);
      expect(d.reload).not.toHaveBeenCalled();
      expect(d.scanCommit).not.toHaveBeenCalled();
      d.setUnavailable(false);
      await d.flush();
      expect(d.navRef.itemCount).toBe(count);
    });
  });

  test(`${provider}: dismissing the setup banner does not re-enable an action that cannot work`, async () => {
    await withSetup(await renderProvider(provider), async d => {
      const count = d.navRef.itemCount;
      // Status is idle (the banner was closed), but the provider still is not set up.
      d.state.providers.register({ id: provider, displayName: provider, isAvailable: () => false });
      await d.flush();
      expect(d.navRef.itemCount).toBe(count - 1);
    });
  });
}

test("OpenShift explains its row marks in a legend below the tree, only while it lists resources", async () => {
  await withSetup(await renderProvider("openshift"), async d => {
    const rows = d.rows();
    const legend = rows.findIndex(line => line.includes("● running"));
    expect(rows[legend]).toMatch(/✓ passed {2}● running {2}✗ failed/);
    for (const [marker, label, color] of [
      ["✓", "passed", d.theme.success],
      ["●", "running", d.theme.info],
      ["✗", "failed", d.theme.error],
    ])
      expect(d.cellAt(rows[legend].indexOf(`${marker} ${label}`), legend)?.fg).toEqual(rgba(color));
    d.setOpenshiftEmpty(true);
    await d.flush();
    expect(d.frame()).not.toContain("● running");
  });
});

test("OpenShift tree lines close on the last group and the last stream", async () => {
  await withSetup(await renderProvider("openshift"), async d => {
    expect(d.line("ImageStreams")).toContain("└─ ImageStreams");
    expect(d.line("Pods")).toContain("├─ Pods");
    // The single stream is last: its header and tags hang off blank space, not a dangling │.
    expect(d.line("app")).toMatch(/└─ app/);
    expect(d.line("z-tag")).toMatch(/^\s*│? {4,}\s*└─ z-tag/);
  });
});

test("GitHub explains its marks in a legend below the tree, only while it lists runs", async () => {
  await withSetup(await renderProvider("github-actions", false), async d => {
    const rows = d.rows();
    const legend = rows.findIndex(line => line.includes("skipped"));
    // Items wrap whole: cancelled goes to the line below.
    expect(rows[legend]).toMatch(/✓ passed {2}● running {2}● queued {2}✗ failed {2}– skipped/);
    expect(rows[legend + 1]).toContain("○ cancelled");
    expect(d.cellAt(rows[legend + 1]?.indexOf("○ cancelled") ?? -1, legend + 1)?.fg).toEqual(
      rgba(d.theme.foregroundMuted),
    );
    d.setHasData(false);
    await d.flush();
    expect(d.frame()).not.toContain("skipped");
  });
});

test("Jenkins explains its marks in a legend below the tree, only while it lists builds", async () => {
  await withSetup(await renderProvider("jenkins", false), async d => {
    const rows = d.rows();
    const legend = rows.findIndex(line => line.includes("skipped"));
    expect(rows[legend]).toMatch(/✓ passed {2}● running {2}● queued {2}✗ failed {2}– skipped {2}○ aborted/);
    for (const [marker, label, color] of [
      ["✓", "passed", d.theme.success],
      ["●", "running", d.theme.info],
      ["●", "queued", d.theme.foregroundMuted],
      ["✗", "failed", d.theme.error],
      ["–", "skipped", d.theme.foregroundMuted],
      ["○", "aborted", d.theme.foregroundMuted],
    ])
      expect(d.cellAt(rows[legend].indexOf(`${marker} ${label}`), legend)?.fg).toEqual(rgba(color));
    d.setHasData(false);
    await d.flush();
    expect(d.frame()).not.toContain("skipped");
  });
});

test("OpenShift namespaces without resources are neither cursor stops nor hidden rows", async () => {
  await withSetup(await renderProvider("openshift"), async d => {
    d.setOpenshiftEmpty(true);
    await d.flush();
    expect(d.navRef.itemCount).toBe(1);
    expect(d.frame()).toContain("total resources");
  });
});

test("Snyk severity/finding/scan actions ignore empty severities and loading scans", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    expect(d.navRef.itemCount).toBe(8);
    await assertHoverAndRightClick(d, "HIGH");
    await assertHoverAndRightClick(d, "CVE-2026-0001");
    await d.click("CVE-2026-0001");
    expect(d.state.detailCursorIndex()).toBe(5);
    expect(d.state.detailCursorAction()).toBe("collapse");
    expect(d.frame()).toContain("high vulnerability metadata");
    expect(d.navRef.itemRefs[5] === d.text("CVE-2026-0001").parent).toBe(true);
    await d.click("CVE-2026-0001");
    expect(d.frame()).not.toContain("high vulnerability metadata");
    await d.click("HIGH");
    expect(d.navRef.itemCount).toBe(7);
    expect(d.frame()).not.toContain("CVE-2026-0001");
    await d.click("CVE-2026-0002");
    expect(d.state.detailCursorIndex()).toBe(6);
    expect(d.frame()).toContain("medium vulnerability metadata");
    await d.click("MEDIUM");
    expect(d.navRef.itemCount).toBe(6);
    const cursor = d.state.detailCursorIndex();
    const action = d.state.detailCursorAction();
    for (const label of ["CRITICAL", "LOW"]) {
      const p = d.point(label);
      const bg = d.cellAt(p.x, p.y)?.bg;
      await d.move(p);
      await d.click(label);
      expect(d.cellAt(p.x, p.y)?.bg).toEqual(bg);
      expect(d.state.detailCursorIndex()).toBe(cursor);
      expect(d.state.detailCursorAction()).toBe(action);
      expect(d.navRef.itemCount).toBe(6);
    }
    await assertHoverAndRightClick(d, "Rescan commit");
    expect(d.scanCommit).not.toHaveBeenCalled();
    await d.click("Rescan commit");
    expect(d.scanCommit).toHaveBeenLastCalledWith(sha, true);
    d.setLoading(true);
    await d.flush();
    await d.click("Rescan commit");
    expect(d.scanCommit).toHaveBeenCalledTimes(1);
    expect(d.state.detailCursorAction()).toBeNull();
    d.setLoading(false);
    d.setHasData(false);
    await d.flush();
    expect(d.navRef.itemCount).toBe(1);
    expect(d.frame()).not.toContain("Enter vulnerability filter…");
    await d.click("Scan commit");
    expect(d.scanCommit).toHaveBeenLastCalledWith(sha, false);
  });
});

test("Snyk filter keeps severity rows and expansion choices, filtering only findings with original/current counts", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    expect(d.point("Enter vulnerability filter…").y).toBe(d.point("Rescan commit").y + 4);
    expect(d.frame()).not.toContain("Filter:");
    expect(d.frame()).not.toContain("total vulnerabilities");
    const rows = d.rows();
    const high = rows.findIndex(line => line.includes("▾ HIGH"));
    expect(rows[high]).toMatch(/▾ HIGH\s+1\s*$/);
    expect(rows[high - 1]).toContain("CRITICAL");
    expect(rows[high - 2].trim()).toBe("");
    expect(d.line("CRITICAL")).toMatch(/^\s{9}· CRITICAL\s+0\s*$/);
    expect(rows[high + 1]).toContain("└─ ▸ CVE-2026-0001");
    await d.click("CVE-2026-0001");
    expect(d.frame()).toContain("high vulnerability metadata");
    await d.click("filter");
    await d.type("high-package");
    expect(d.state.detailCursorIndex()).toBe(3);
    expect(d.frame()).toContain("CVE-2026-0001");
    expect(d.frame()).not.toContain("CVE-2026-0002");
    for (const severity of ["CRITICAL", "HIGH", "MEDIUM", "LOW"]) expect(d.frame()).toContain(severity);
    expect(d.line("HIGH")).toContain("1/1");
    expect(d.line("MEDIUM")).toContain("0/1");
    expect(d.line("MEDIUM")).toMatch(/^\s*· MEDIUM/);
    expect(d.cellOf("MEDIUM")?.fg).toEqual(rgba(d.theme.foregroundMuted));
    expect(d.frame()).toContain("high vulnerability metadata");
    expect(d.navRef.itemCount).toBe(10);
    await d.key("ESCAPE");
    expect(d.frame()).toContain("CVE-2026-0001");
    await d.key("ESCAPE");
    expect(d.frame()).toContain("CVE-2026-0002");
    expect(d.frame()).toContain("high vulnerability metadata");
    expect(d.line("MEDIUM")).not.toContain("/1");
  });
});

test("a drag over the filter's placeholder starts no filter; a click starts it as the mouse is let go", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    const input = () => d.findNode(InputRenderable);
    const at = d.point("Enter vulnerability filter…");
    const half = Math.floor("Enter vulnerability filter…".length / 2);
    await d.mockMouse.drag(at.x - half, at.y, at.x + half, at.y);
    await d.flush();
    expect(input().focused).toBe(false);
    await d.mockMouse.pressDown(at.x, at.y);
    await d.flush();
    expect(input().focused).toBe(false);
    await d.mockMouse.release(at.x, at.y);
    await d.flush();
    expect(input().focused).toBe(true);
  });
});

test("filtered zero counts stay muted and clearing preserves collapsed severity branches", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    await d.click("HIGH");
    expect(d.frame()).not.toContain("CVE-2026-0001");
    await d.click("filter");
    await d.type("medium-package-missing");
    const lines = d.rows();
    for (const label of ["medium-package-missing", "CRITICAL", "HIGH", "MEDIUM", "LOW"]) {
      const y = lines.findIndex(line => line.includes(label));
      expect(y).toBeGreaterThanOrEqual(0);
      const x = lines[y].lastIndexOf("0");
      expect(x).toBeGreaterThanOrEqual(0);
      expect(d.cellAt(x, y)?.fg).toEqual(rgba(d.theme.foregroundMuted));
    }
    expect(d.frame()).not.toContain("No matching vulnerabilities.");
    await d.keys("ESCAPE", "ESCAPE");
    expect(d.frame()).not.toContain("CVE-2026-0001");
    expect(d.frame()).toContain("CVE-2026-0002");
  });
});

test("Snyk entries show CVE + fix tag; details expose copyable package/via/manifest rows and fix line", async () => {
  const copy = mock((_text: string, _id: string) => {});
  const spy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  try {
    await withSetup(await renderProvider("snyk"), async d => {
      d.setSnykScan({
        ...scan,
        findings: [
          {
            ...scan.findings[0],
            dependencyType: "transitive",
            dependencyPath: ["org.fixture:parent@1.0.0", "high-package@1.0.0"],
            cvssScore: 9.8,
            exploit: "Mature",
          },
          { ...scan.findings[0], targetFile: "api/package.json", fixedVersion: null },
          {
            ...scan.findings[0],
            targetFile: "web/package.json",
            dependencyType: "transitive",
            dependencyPath: ["parent@1.0.0", "high-package@1.0.0"],
            upgradeDependency: "parent",
            upgradeVersion: "1.2.0",
          },
        ],
      });
      await d.flush();
      const rows = d.rows().filter(line => line.includes("CVE-2026-0001"));
      expect(rows[0]).toMatch(/CVE-2026-0001\s+! 9\.8 ●\s*$/);
      expect(rows[0].indexOf("●")).toBe(rows[1].indexOf("●"));
      expect(rows[1]).toMatch(/CVE-2026-0001\s+●\s*$/);
      expect(rows[2]).toMatch(/CVE-2026-0001\s+●\s*$/);
      for (const cveRow of rows) expect(cveRow).not.toContain("→");
      expect(d.frame()).not.toContain("package.json");
      const legend = d.lineIndex("mature exploit");
      const legendLine = d.rows()[legend];
      expect(legendLine).toMatch(/● upgrade {2}● override {2}● no fix {2}! mature exploit/);
      for (const [marker, label, color] of [
        ["●", "upgrade", d.theme.success],
        ["●", "override", d.theme.warning],
        ["●", "no fix", d.theme.foregroundMuted],
        ["!", "mature exploit", d.theme.error],
      ])
        expect(d.cellAt(legendLine.indexOf(`${marker} ${label}`), legend)?.fg).toEqual(rgba(color));
      let node: Renderable | null = d.text("mature exploit");
      while (node && node !== d.scrollbox) node = node.parent;
      expect(node).toBeNull();
      expect(d.rows()[legend - 1].trim()).toBe("");
      expect(legendLine.trimEnd().length).toBe(rows[0].trimEnd().length);
      const y = d.rows().indexOf(rows[0]);
      const x = rows[0].lastIndexOf("●");
      expect(d.cellAt(x, y)?.fg).toEqual(rgba(d.theme.warning));
      expect(d.cellAt(rows[0].lastIndexOf("!"), y)?.fg).toEqual(rgba(d.theme.error));
      expect(d.cellAt(rows[0].lastIndexOf("9.8"), y)?.fg).toEqual(rgba(d.theme.severityHigh));
      expect(d.cellAt(rows[0].indexOf("CVE"), y)?.fg).toEqual(rgba(d.theme.foreground));
      await d.click({ x, y });
      const frame = d.frame();
      for (const text of [
        "high vulnerability metadata",
        "high-package@1.0.0",
        "via parent@1.0.0",
        "package.json",
        "Fixed in 2.0.0",
        "Exploit: Mature",
      ])
        expect(frame).toContain(text);
      expect(frame).not.toContain("override required");
      expect(d.cellOf("Fixed in 2.0.0")?.fg).toEqual(rgba(d.theme.warning));
      await d.click("high vulnerability metadata");
      expect(copy).toHaveBeenLastCalledWith("high vulnerability metadata", expect.stringContaining(":title"));
      expect(frame).not.toContain("org.fixture");
      await d.click("via parent@1.0.0");
      expect(d.frame()).toContain("via org.fixture:parent@1.0.0");
      expect(copy).toHaveBeenLastCalledWith("org.fixture:parent@1.0.0", expect.stringContaining(":via"));
      expect(d.state.detailCursorAction()).toBe("copy");
      await d.keys("ARROW_DOWN", "RETURN");
      expect(copy).toHaveBeenLastCalledWith("package.json", expect.stringContaining(":manifest"));
      for (const [text, id] of [
        ["Mature", ":exploit"],
        ["Fixed in 2.0.0", ":fix"],
      ]) {
        await d.keys("ARROW_DOWN", "RETURN");
        expect(copy).toHaveBeenLastCalledWith(text, expect.stringContaining(id));
      }
      await d.key("ARROW_DOWN");
      expect(d.state.detailCursorAction()).toBe("expand");
      await d.click("Copy scan as JSON");
      const [json, id] = copy.mock.calls.at(-1) ?? [];
      expect(id).toBe("copyJson");
      const copied = JSON.parse(json ?? "{}");
      // Its prompt (Menu → Prompts) comes first: the default, as nothing changed it.
      expect(Object.keys(copied)[0]).toBe("prompt");
      expect(copied.prompt).toBe(SNYK_SCAN_COPY.prompt);
      expect(copied.commit).toBe(sha);
      expect(copied.findings).toHaveLength(3);
      expect(copied.findings[0]).toMatchObject({ cves: ["CVE-2026-0001"], dependency: "high-package" });
      expect(copied.filter).toBeNull();
      expect(copied.filteredCounts).toEqual({ critical: 0, high: 3, medium: 0, low: 0 });
      expect(JSON.stringify(copied)).not.toContain("graphs");
      await d.click("filter");
      await d.type("api/package.json");
      await d.key("RETURN");
      await d.click("Copy scan as JSON");
      const filtered = JSON.parse(copy.mock.calls.at(-1)?.[0] ?? "{}");
      expect(filtered.filter).toBe("api/package.json");
      expect(filtered.counts).toEqual(copied.counts);
      expect(filtered.filteredCounts).toEqual({ critical: 0, high: 1, medium: 0, low: 0 });
      expect(filtered.findings.map((finding: { targetFile: string }) => finding.targetFile)).toEqual([
        "api/package.json",
      ]);
    });
  } finally {
    spy.mockRestore();
  }
});

test("Group by cycles severity → dependency; groups list targets and CVEs under each direct dependency", async () => {
  const copy = mock((_text: string, _id: string) => {});
  const spy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  try {
    await withSetup(await renderProvider("snyk"), async d => {
      const transitive = {
        dependencyType: "transitive" as const,
        dependencyPath: ["org.fixture:starter@4.1.1", "high-package@1.0.0"],
      };
      d.setSnykScan({
        ...scan,
        findings: [
          { ...scan.findings[0], ...transitive, cvssScore: 9.3, exploit: "Mature" },
          {
            ...scan.findings[1],
            ...transitive,
            dependency: "medium-package",
            installedVersion: "10.0.0",
            fixedVersion: "10.0.10",
          },
          {
            ...scan.findings[1],
            ...transitive,
            id: "finding-unfixed",
            cves: ["CVE-2026-0008"],
            dependency: "unfixed-package",
            fixedVersion: null,
          },
          {
            ...scan.findings[0],
            id: "finding-none",
            cves: ["CVE-2026-0009"],
            targetFile: "api/package.json",
            fixedVersion: null,
          },
        ],
      });
      await d.flush();
      expect(d.line("Group by")).toMatch(/Group by\s+\[severity\]/);
      expect(d.point("Group by").y).toBe(d.point("Rescan commit").y + 3);
      expect(d.point("Enter vulnerability filter…").y).toBe(d.point("Group by").y + 1);
      await d.click("Group by");
      expect(d.line("Group by")).toMatch(/Group by\s+\[dependency\]/);
      expect(d.state.detailCursorAction()).toBe("switch");
      expect(d.frame()).not.toContain("HIGH");
      expect(d.frame()).not.toContain("no fix available");
      expect(d.line("▾ starter@4.1.1")).toMatch(/starter@4\.1\.1\s+3\s*$/);
      expect(d.line("▾ high-package@1.0.0")).toMatch(/high-package@1\.0\.0\s+1\s*$/);
      const bold = (text: string) => {
        const y = d.lineIndex(text);
        const span = d.cellAt(d.line(text).indexOf(text.replace(/^[▾▸] /, "")), y);
        return ((span?.attributes ?? 0) & TextAttributes.BOLD) !== 0;
      };
      expect(bold("▾ starter@4.1.1")).toBe(true);
      expect(bold("▾ medium-package")).toBe(false);
      for (const name of ["high-package", "medium-package", "unfixed-package"])
        expect(d.line(`▾ ${name}`)).toMatch(new RegExp(`├─ ▾ ${name}\\s+1\\s*$|└─ ▾ ${name}\\s+1\\s*$`));
      expect(d.frame()).not.toMatch(/package\s+\d+\.\d+\.\d+ →/);
      expect(d.lineIndex("▾ starter@4.1.1")).toBeLessThan(d.lineIndex("▾ high-package@1.0.0"));
      const selfY = d.lineIndex("▾ self");
      expect(d.line("▾ self")).toMatch(/└─ ▾ self\s+1\s*$/);
      expect(d.cellAt(d.line("▾ self").indexOf("self"), selfY)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      const cveY = d.lineIndex("CVE-2026-0001");
      const cveRow = d.line("CVE-2026-0001");
      expect(cveRow).toMatch(/│ {2}└─ ▸ CVE-2026-0001\s+! 9\.3 ●\s*$/);
      expect(d.cellAt(cveRow.indexOf("CVE"), cveY)?.fg).toEqual(rgba(d.theme.foreground));
      expect(d.cellAt(cveRow.indexOf("9.3"), cveY)?.fg).toEqual(rgba(d.theme.severityHigh));
      expect(d.line("CVE-2026-0008")).not.toContain("→");
      expect(d.frame()).not.toContain("org.fixture");
      await d.click("CVE-2026-0001");
      expect(d.frame()).toContain("high vulnerability metadata");
      await d.click({ x: d.line("▾ high-package").indexOf("high-package"), y: d.lineIndex("▾ high-package") });
      expect(d.frame()).not.toContain("CVE-2026-0001");
      await d.click({ x: d.line("▸ high-package").indexOf("high-package"), y: d.lineIndex("▸ high-package") });
      expect(d.frame()).toContain("CVE-2026-0001");
      expect(d.frame()).not.toContain("high vulnerability metadata");
      await d.click("CVE-2026-0001");
      await d.click("starter@4.1.1");
      expect(d.frame()).not.toContain("medium-package");
      await d.click("starter@4.1.1");
      expect(d.line("medium-package")).toContain("▸ medium-package");
      expect(d.frame()).not.toContain("CVE-2026-0001");
      await d.click({ x: d.line("▸ high-package").indexOf("high-package"), y: d.lineIndex("▸ high-package") });
      expect(d.frame()).not.toContain("high vulnerability metadata");
      await d.click("filter");
      await d.type("medium-package");
      expect(d.frame()).toContain("1/4");
      expect(d.line("starter@4.1.1")).toMatch(/starter@4\.1\.1\s+1\/3\s*$/);
      expect(d.line("▸ medium-package")).toMatch(/medium-package\s+1\/1\s*$/);
      expect(d.line("· high-package ")).toMatch(/· high-package\s+0\/1\s*$/);
      expect(d.line("· high-package@1.0.0")).toMatch(/· high-package@1\.0\.0\s+0\/1\s*$/);
      const emptyY = d.lineIndex("· high-package@1.0.0");
      expect(d.cellAt(d.line("· high-package@1.0.0").indexOf("high-package"), emptyY)?.fg).toEqual(
        rgba(d.theme.foregroundMuted),
      );
      await d.keys("ESCAPE", "ESCAPE");
      await d.click("Group by");
      expect(d.line("Group by")).toMatch(/Group by\s+\[severity\]/);
      expect(d.frame()).toContain("HIGH");
    });
  } finally {
    spy.mockRestore();
  }
});

test("closing a severity closes its open CVEs", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    await d.click("CVE-2026-0001");
    expect(d.frame()).toContain("high vulnerability metadata");
    await d.click("HIGH");
    await d.click("HIGH");
    expect(d.frame()).toContain("CVE-2026-0001");
    expect(d.frame()).not.toContain("high vulnerability metadata");
  });
});

test("Snyk scan without vulnerabilities hides copy, group by, and filter rows", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    d.setSnykScan(makeSnykScan({ findings: [] }));
    await d.flush();
    for (const hidden of ["Copy scan as JSON", "Group by", "Enter vulnerability filter…"])
      expect(d.frame()).not.toContain(hidden);
    expect(d.navRef.itemCount).toBe(1);
    expect(d.frame()).not.toContain("mature exploit");
    expect(d.rows()[d.lineIndex("Rescan commit") + 2]).toMatch(/^\s{9}· CRITICAL\s+0\s*$/);
  });
});

for (const provider of ["github-actions", "jenkins", "openshift", "snyk"] as const) {
  test(`${provider} sidebar keeps selectable rows and has no mouse actions`, async () => {
    await withSetup(await renderProvider(provider, false), async d => {
      if (provider === "github-actions" || provider === "jenkins") {
        d.actions.setDetailCursorIndex(1);
        d.navRef.activateCurrentItem();
        await d.flush();
      }
      const labels =
        provider === "github-actions"
          ? ["Reload commit", "Workflow 1", "GitHub job 1"]
          : provider === "jenkins"
            ? ["Reload commit", "Build 1", "Jenkins stage 1"]
            : provider === "openshift"
              ? ["Reload commit", "team-a", "team-a-pod", "a-tag"]
              : ["Rescan commit", "HIGH", "CVE-2026-0001"];
      await assertSidebarReadOnly(d, labels);
      expect(d.reload).not.toHaveBeenCalled();
      expect(d.openGithub).not.toHaveBeenCalled();
      expect(d.openJenkins).not.toHaveBeenCalled();
      expect(d.openResource).not.toHaveBeenCalled();
      expect(d.scanCommit).not.toHaveBeenCalled();
    });
  });
}

const dependencyScan: SnykScanResult = {
  ...scan,
  dependencyProjects: [
    makeSnykDepProject(
      [
        { id: "root", name: "fixture" },
        { id: "high", name: "high-package" },
      ],
      [
        { nodeId: "root", pkgId: "root", deps: ["high"], scope: "unknown" },
        { nodeId: "high", pkgId: "high" },
      ],
    ),
  ],
};

test("Dependencies marks vulnerable packages with a severity triangle, pins its legend, and v jumps to their findings", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    d.setSnykScan(dependencyScan);
    d.actions.setDetailActiveTab("snyk-deps");
    await d.flush();
    const lines = d.rows();
    const legend = lines.findIndex(line => line.includes("▲ critical"));
    expect(lines[legend]).toMatch(/▲ critical {2}▲ high {2}▲ medium {2}▲ low\s*$/);
    expect(lines[legend - 1].trim()).toBe("");
    for (const [label, color] of [
      ["critical", d.theme.severityCritical],
      ["high", d.theme.severityHigh],
      ["medium", d.theme.severityMedium],
      ["low", d.theme.severityLow],
    ] as const) {
      const x = lines[legend].indexOf(`▲ ${label}`);
      expect(d.cellAt(x, legend)?.fg).toEqual(rgba(color));
      expect(d.cellAt(x + 2, legend)?.fg).toEqual(rgba(d.theme.foregroundMuted));
    }
    expect(d.frame()).not.toContain("▲ upgrade");
    expect(d.line("high-package@1.0.0")).toMatch(/high-package@1\.0\.0\s+▲\s*$/);
    await d.click("high-package@1.0.0");
    expect(d.frame()).toContain("v vulnerabilities");
    await d.key("v");
    expect(d.state.detailActiveTab()).toBe("snyk");
    expect(d.frame()).toContain("high-package@1.0.0");
    expect(d.frame()).toContain("CVE-2026-0001");
    expect(d.frame()).not.toContain("CVE-2026-0002");
    d.setSnykScan(makeSnykScan({ findings: [] }));
    d.actions.setDetailActiveTab("snyk-deps");
    await d.flush();
    expect(d.frame()).not.toContain("▲ severity");
  });
});

test("Snyk tabs keep their view across tab switches for the same scan, and start fresh after a rescan", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    d.setSnykScan(dependencyScan);
    d.actions.setDetailActiveTab("snyk-deps");
    await d.flush();
    await d.click("Group by");
    await d.click("Scope");
    await d.click("Enter dependency filter…");
    await d.type("high");
    await d.key("ESCAPE");
    await d.click("high-package@1.0.0");
    const depsCursor = d.state.detailCursorIndex();
    expect(depsCursor).toBeGreaterThan(4);
    await d.key("ARROW_LEFT");
    expect(d.state.detailActiveTab()).toBe("snyk");
    await d.click("Group by");
    expect(d.frame()).toContain("[dependency]");
    await d.key("ARROW_RIGHT");
    expect(d.state.detailActiveTab()).toBe("snyk-deps");
    for (const text of ["[package]", "[prod]", "high-package@1.0.0"]) expect(d.frame()).toContain(text);
    expect(d.frame()).toMatch(/^\s*high\s+1\/1\s*$/m);
    expect(d.state.detailCursorIndex()).toBe(depsCursor);
    await d.key("ARROW_LEFT");
    expect(d.frame()).toContain("[dependency]");
    expect(d.state.detailCursorIndex()).toBe(2);
    await d.key("ARROW_RIGHT");
    d.actions.setDetailCursorIndex(4);
    await d.flush();
    await d.keys("ESCAPE", "ARROW_LEFT", "ARROW_RIGHT");
    expect(d.state.detailCursorIndex()).toBe(4);
    await d.key("ARROW_LEFT");
    expect(d.state.detailActiveTab()).toBe("snyk");
    d.setSnykScan({ ...dependencyScan, scannedAt: "2026-08-25T10:00:00.000Z" });
    await d.flush();
    expect(d.frame()).toContain("[severity]");
    await d.key("ARROW_RIGHT");
    for (const text of ["[tree]", "[all]", "Enter dependency filter…"]) expect(d.frame()).toContain(text);
    expect(d.state.detailCursorIndex()).toBe(0);
  });
});

test("a rescan while Dependencies stays open also resets its Scope and Group by", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    d.setSnykScan(dependencyScan);
    d.actions.setDetailActiveTab("snyk-deps");
    await d.flush();
    await d.click("Group by");
    await d.click("Scope");
    expect(d.frame()).toContain("[package]");
    expect(d.frame()).toContain("[prod]");
    d.setSnykScan({ ...dependencyScan, scannedAt: "2026-08-26T10:00:00.000Z" });
    await d.flush();
    expect(d.frame()).toContain("[tree]");
    expect(d.frame()).toContain("[all]");
  });
});

test("Vulnerabilities highlights filter hits in row text", async () => {
  await withSetup(await renderProvider("snyk"), async d => {
    d.setSnykScan(scan);
    await d.flush();
    await d.click("filter");
    await d.type("0001");
    const y = d.lineIndex("CVE-2026-0001");
    const row = d.rows()[y];
    expect(d.cellAt(row.indexOf("0001"), y)?.fg).toEqual(rgba(d.theme.snykBg));
    expect(d.cellAt(row.indexOf("CVE"), y)?.fg).toEqual(rgba(d.theme.foreground));
  });
});
