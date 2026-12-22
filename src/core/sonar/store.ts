/**
 * What Sonar's service holds for the open repository: every analysis, each project's queue, which branches Sonar lists
 * and which analysis is each one's newest, the open issues read, the projects' names, and each commit's analyses and
 * badge worked out from them. Nothing here asks Sonar or the cache: the service reads, this keeps.
 */

import type { GraphBadge } from "../provider-model";
import { latestAnalyses, shownAnalysis, sonarBadgeCounts } from "./commit-data";
import type { SonarAnalysis, SonarCommitData, SonarIssues, SonarQueuedScan } from "./types";
import { sonarTime } from "./values";

/** A branch as a fetch read it whole: its newest analysis's date, and the analyses it read that weren't held. */
export interface BranchRead {
  /** `project\0branch`. */
  id: string;
  date: string | null;
  /** Its newest analysis's key. */
  latest: string | null;
  fresh: SonarAnalysis[];
}

/** What a fetch read of one project: the branches read whole, its queue (null: not read) and every branch listed. */
export interface ProjectTake {
  /** Its name, when Sonar said it in this read. */
  name?: string;
  branches: readonly BranchRead[];
  queue: SonarQueuedScan[] | null;
  listed: readonly { id: string; date: string | null }[];
}

/** How many analyses' issues the cache has are held too: the last ones used (a commit's tab shows a few). */
const ISSUES_HELD = 10;

export function createSonarStore() {
  /** Every analysis held, by its key. */
  const analyses = new Map<string, SonarAnalysis>();
  /** Each project's queue as Sonar last said it: a project that failed to answer keeps its own. */
  const queuedByProject = new Map<string, SonarQueuedScan[]>();
  const queued = () => [...queuedByProject.values()].flat();
  const commitData = new Map<string, SonarCommitData>();
  /**
   * Each branch's newest analysis date when it was last read (`project\0branch`): an unchanged one isn't read again.
   */
  const branchRead = new Map<string, string | null>();
  /**
   * Every branch Sonar listed this session, shown or not, with its newest analysis's date (`project\0branch`), and the
   * projects listed: an analysis is its branch's newest when its date is that, and a branch Sonar no longer lists has
   * no newest.
   */
  const listedBranches = new Map<string, string | null>();
  const listedProjects = new Set<string>();
  /**
   * Each analysis's open issues asked for this session, by its key, as read while it was its branch's newest (Sonar
   * keeps none for an older one). The cache keeps them apart from the analyses, so an analysis keeps them after a
   * newer one comes. Held here, the most recently used last: of those the cache has (`issuesOnDisk`), only the last
   * few, the others read from it again when asked; one it couldn't keep stays for the session.
   */
  const issues = new Map<string, SonarIssues>();
  const issuesOnDisk = new Set<string>();

  /** Held as the most recently used, then those on disk beyond the last few let go. */
  function holdIssues(key: string, list: SonarIssues): void {
    issues.delete(key);
    issues.set(key, list);
    let extra = [...issues.keys()].filter(held => issuesOnDisk.has(held)).length - ISSUES_HELD;
    for (const held of issues.keys()) {
      if (extra <= 0) break;
      if (issuesOnDisk.has(held)) {
        issues.delete(held);
        extra--;
      }
    }
  }
  /** Each project's name, asked until Sonar says it; its key meanwhile. */
  const projectNames = new Map<string, string>();

  /** Each commit's analyses and queued scans again, newest first, and the badge each commit shows. */
  function rebuild(): Map<string, GraphBadge> {
    commitData.clear();
    const entry = (sha: string) => {
      const data = commitData.get(sha) ?? { sha, analyses: [], queued: [] };
      commitData.set(sha, data);
      return data;
    };
    for (const analysis of analyses.values()) entry(analysis.sha).analyses.push(analysis);
    for (const scan of queued()) entry(scan.sha).queued.push(scan);
    const badges = new Map<string, GraphBadge>();
    for (const data of commitData.values()) {
      data.analyses.sort((a, b) => sonarTime(b.date) - sonarTime(a.date));
      const newest = data.analyses[0];
      // A commit analysed again counts as its newest analysis says, per project and branch: an earlier failure fixed.
      const latest = latestAnalyses(data.analyses);
      const failed = latest.some(analysis => analysis.gate === "failed");
      const passed = latest.some(analysis => analysis.gate === "passed");
      const waiting = data.queued.length > 0;
      const badge = failed ? "fail" : waiting ? "running" : passed ? "pass" : "unknown";
      badges.set(data.sha, {
        sha: data.sha,
        badge,
        passCount: latest.filter(analysis => analysis.gate === "passed").length,
        failCount: latest.filter(analysis => analysis.gate === "failed").length,
        runningCount: data.queued.length,
        latestRunAt: newest?.date ?? data.queued[0]?.submittedAt ?? "",
        latestStatus: badge,
        // What its badges count: the column is as wide as the widest row's.
        counts: sonarBadgeCounts(shownAnalysis(data)),
      });
    }
    return badges;
  }

  /** The branches Sonar lists for a project now, shown or not: which analysis is each one's newest. */
  function noteListed(project: string, branches: readonly { id: string; date: string | null }[]): void {
    for (const id of [...listedBranches.keys()]) if (id.startsWith(`${project}\0`)) listedBranches.delete(id);
    for (const branch of branches) listedBranches.set(branch.id, branch.date);
    listedProjects.add(project);
  }

  /**
   * Whether the analysis is its branch's newest, as Sonar last listed the project's branches (every fetch, and after
   * each issue read): its date is the branch's newest analysis's. Not when Sonar no longer lists the branch. Null
   * before the project was listed this session.
   */
  function isNewest(analysis: SonarAnalysis): boolean | null {
    if (analysis.sonarBranch === null) return false;
    if (!listedProjects.has(analysis.project)) return null;
    const date = listedBranches.get(`${analysis.project}\0${analysis.sonarBranch}`);
    return date !== null && date !== undefined && sonarTime(date) === sonarTime(analysis.date);
  }

  /** The analysis of this project's branch just before `date`: in what Sonar listed, or held from before. */
  function predecessor(
    project: string,
    sonarBranch: string,
    date: string,
    listed: readonly { key: string; date: string }[],
  ): { key: string; date: string } | null {
    const time = sonarTime(date);
    const candidates = [
      ...listed.map(ref => ({ key: ref.key, date: ref.date })),
      ...[...analyses.values()]
        .filter(analysis => analysis.project === project && analysis.sonarBranch === sonarBranch)
        .map(analysis => ({ key: analysis.key, date: analysis.date })),
    ].filter(candidate => sonarTime(candidate.date) < time);
    return candidates.sort((a, b) => sonarTime(b.date) - sonarTime(a.date))[0] ?? null;
  }

  /**
   * What each project that answered gave, all at once: its analyses, the branches they were read from, which branches
   * Sonar has now, its queue, its name. A project no longer configured takes its queue along. Returns the analyses new
   * to it.
   */
  function take(reads: readonly (readonly [string, ProjectTake])[], configured: ReadonlySet<string>): SonarAnalysis[] {
    const fresh = reads.flatMap(([, read]) => read.branches.flatMap(branch => branch.fresh));
    for (const analysis of fresh) analyses.set(analysis.key, analysis);
    for (const [project, read] of reads) {
      if (read.name) projectNames.set(project, read.name);
      for (const branch of read.branches) branchRead.set(branch.id, branch.date);
      noteListed(project, read.listed);
      if (read.queue) queuedByProject.set(project, read.queue);
    }
    for (const project of queuedByProject.keys()) if (!configured.has(project)) queuedByProject.delete(project);
    return fresh;
  }

  /** Cached analyses not held yet, kept when `keep` says so. Whether any was. */
  function adopt(cached: Iterable<SonarAnalysis>, keep: (analysis: SonarAnalysis) => boolean): boolean {
    let changed = false;
    for (const analysis of cached) {
      if (analyses.has(analysis.key) || !keep(analysis)) continue;
      analyses.set(analysis.key, analysis);
      changed = true;
    }
    return changed;
  }

  return {
    analyses: analyses as ReadonlyMap<string, SonarAnalysis>,
    branchRead: branchRead as ReadonlyMap<string, string | null>,
    issues: issues as ReadonlyMap<string, SonarIssues>,
    projectNames: projectNames as ReadonlyMap<string, string>,
    /** An analysis's open issues held, now the most recently used. */
    issuesOf: (key: string): SonarIssues | undefined => {
      const list = issues.get(key);
      if (list) holdIssues(key, list);
      return list;
    },
    /** Whether an analysis's open issues are held or on disk. */
    knowsIssues: (key: string) => issues.has(key) || issuesOnDisk.has(key),
    /** An analysis's open issues, read from Sonar (not on disk yet) or the cache (`onDisk`). */
    keepIssues: (key: string, list: SonarIssues, onDisk = false) => {
      if (onDisk) issuesOnDisk.add(key);
      else issuesOnDisk.delete(key);
      holdIssues(key, list);
    },
    /** An analysis's open issues written to disk, unless others were kept since. */
    issuesSaved: (key: string, list: SonarIssues) => {
      if (issues.get(key) !== list) return;
      issuesOnDisk.add(key);
      holdIssues(key, list);
    },
    /** Every branch is read again on the next fetch, changed or not. */
    readBranchesAgain: () => branchRead.clear(),
    queued,
    rebuild,
    noteListed,
    isNewest,
    predecessor,
    take,
    adopt,
    /** A commit's analyses and queued scans, or null when it has none. */
    commit: (sha: string) => commitData.get(sha.toLowerCase()) ?? commitData.get(sha) ?? null,
    /** Every analysis and queued scan held. */
    held: () => ({ analyses: [...analyses.values()], queued: queued() }),
    clear: () => {
      analyses.clear();
      queuedByProject.clear();
      commitData.clear();
      branchRead.clear();
      listedBranches.clear();
      listedProjects.clear();
      issues.clear();
      issuesOnDisk.clear();
      projectNames.clear();
    },
  };
}

export type SonarStore = ReturnType<typeof createSonarStore>;
