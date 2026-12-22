/**
 * A repository's pull requests as the GitHub service holds them: the open ones and those merged or closed most
 * recently, read whole now and then and in between only those updated since. The service reads them beside its runs.
 */
import type { ProviderLifecycle } from "../provider-ports";
import type { GitHubApiPort } from "./service";
import type { GitHubPullRequest, GitHubRepo } from "./types";

/**
 * The pull requests are read whole (the open ones and those ended lately, two lists) on the first fetch, on a Reload
 * and at least this often; in between a refresh asks only for those updated since the newest one held, one request.
 * The whole read is what notices one that went out of sight without an update (deleted, or the token lost access).
 */
export const PULLS_FULL_EVERY_MS = 15 * 60_000;
/**
 * GitHub's update times are to the second, and two can share one: the list of updated ones reaches this far back past
 * the newest held, so one updated in the same second as it is not missed. What it reads again is the same.
 */
export const PULLS_OVERLAP_MS = 60_000;
/**
 * How far this machine's clock may be ahead of GitHub's: the list of updated ones reaches at least this far back past
 * the last whole read. Without it a repository whose newest pull request is old (or with none) would list every one
 * updated since, ended long ago included.
 */
export const PULLS_CLOCK_SKEW_MS = 10 * 60_000;

export interface PullRequestPorts {
  api: Pick<GitHubApiPort, "fetchOpenPullRequests" | "fetchClosedPullRequests" | "fetchUpdatedPullRequests">;
  /** The open repository's GitHub repository, when its host is trusted. */
  repo: () => GitHubRepo | null;
  /** The token for the settings now, or null. */
  token: () => Promise<string | null>;
  repoPath: () => string;
  lifecycle: () => Pick<ProviderLifecycle, "getEpoch" | "isCurrent" | "runRequest">;
  /** The lists changed: what shows them reads again. */
  onDataChange: () => void;
  /** The time, in milliseconds since 1970 (`Date.now`): when the pull requests were last read whole. */
  now?: () => number;
}

export function createPullRequests(ports: PullRequestPorts) {
  const lifecycle = ports.lifecycle;
  const now = () => (ports.now ?? Date.now)();
  /** The open pull requests and those merged or closed most recently, each list as last read (kept on a failure). */
  let pullRequests: GitHubPullRequest[] = [];
  let closedPullRequests: GitHubPullRequest[] = [];
  /** Whether a list was read for this repository: the first fetch reads one, refreshes and Reloads read it again. */
  let pullsRead = false;
  /**
   * When both lists were last read whole (null before, and after a list failed), and the newest update held since: a
   * refresh asks for those updated after the later of the two (each less a margin).
   */
  let pullsWholeAt: number | null = null;
  let pullsNewest = Number.NEGATIVE_INFINITY;
  /**
   * The pull request lists on their way: a newer read stops them (an older answer never overwrites a newer one), and
   * so does a reset. They run beside the fetch of the runs, outside the lifecycle's own requests.
   */
  let pullsRequest: AbortController | null = null;

  /**
   * The open pull requests and the ones merged or closed most recently, read with each fetch of the window. Read whole
   * (two requests side by side) the first time, on a Reload (`whole`) and every 15 minutes; else only those updated
   * since the newest held, merged into what is held. A list that fails keeps its last one and only goes to Debug (the
   * API port says why, once): the runs say what is wrong with the token or the host.
   */
  async function fetchPullRequests(signal?: AbortSignal, whole = false): Promise<void> {
    const epoch = lifecycle().getEpoch();
    const repoPath = ports.repoPath();
    const repo = ports.repo();
    const token = await ports.token();
    // Stopped while the token was read: an abort before the listener below never reaches it.
    if (signal?.aborted || !repo || !token || !lifecycle().isCurrent(epoch, repoPath)) return;
    pullsRequest?.abort();
    const request = new AbortController();
    pullsRequest = request;
    const stop = () => request.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const wholeAt = pullsWholeAt;
    // A clock moved back counts as time gone by too.
    const updatedOnly = !whole && wholeAt !== null && Math.abs(now() - wholeAt) < PULLS_FULL_EVERY_MS;
    // Aborted (with the fetch they run beside, by a newer read, by a reset, by the lifecycle's own stop: suspended or
    // disposed, as its requests are): nothing to say.
    const read = await lifecycle()
      .runRequest(async listSignal => {
        if (updatedOnly) {
          const from = new Date(Math.max(pullsNewest - PULLS_OVERLAP_MS, wholeAt - PULLS_CLOCK_SKEW_MS)).toISOString();
          const updated = await ports.api.fetchUpdatedPullRequests(repo, token, from, listSignal).catch(() => null);
          // More changed than the short list reads: both lists whole, at once.
          if (!updated || updated.error || updated.complete) return { updated } as const;
        }
        const startedAt = now();
        const [open, closed] = await Promise.all([
          ports.api.fetchOpenPullRequests(repo, token, listSignal).catch(() => null),
          ports.api.fetchClosedPullRequests(repo, token, listSignal).catch(() => null),
        ]);
        return { open, closed, startedAt } as const;
      }, request.signal)
      .catch(() => null);
    signal?.removeEventListener("abort", stop);
    if (pullsRequest === request) pullsRequest = null;
    if (!read || request.signal.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
    if ("updated" in read) {
      const { updated } = read;
      if (!updated || updated.error) return;
      mergeUpdatedPullRequests(updated.data);
    } else {
      const { open, closed, startedAt } = read;
      const openRead = !!open && !open.error;
      const closedRead = !!closed && !closed.error;
      if (openRead) {
        pullRequests = open.data;
        pullsRead = true;
      }
      if (closedRead) closedPullRequests = closed.data;
      // One list read and not the other: a pull request in the one read is no longer in the other's held copy (one
      // merged since, or reopened), so it doesn't show in both.
      if (openRead !== closedRead) {
        const read = new Set((openRead ? pullRequests : closedPullRequests).map(pr => pr.number));
        if (openRead) closedPullRequests = closedPullRequests.filter(pr => !read.has(pr.number));
        else pullRequests = pullRequests.filter(pr => !read.has(pr.number));
      } else if (openRead) {
        // Both read, each at its own moment: one merged (or reopened) between the two is in both. Its newer copy
        // stays, the ended one on a tie (to the second).
        const ended = new Map(closedPullRequests.map(pr => [pr.number, pr]));
        const openNewer = new Set<number>();
        const endedNewer = new Set<number>();
        for (const pr of pullRequests) {
          const other = ended.get(pr.number);
          if (!other) continue;
          if (Date.parse(pr.updatedAt) > Date.parse(other.updatedAt)) openNewer.add(pr.number);
          else endedNewer.add(pr.number);
        }
        pullRequests = pullRequests.filter(pr => !endedNewer.has(pr.number));
        closedPullRequests = closedPullRequests.filter(pr => !openNewer.has(pr.number));
      }
      // Only both lists read whole make a starting point: else the next refresh reads them whole again.
      pullsWholeAt = openRead && closedRead ? startedAt : null;
      pullsNewest = openRead && closedRead ? newestUpdate([...open.data, ...closed.data]) : Number.NEGATIVE_INFINITY;
    }
    ports.onDataChange();
  }

  /** The newest update among these, in milliseconds (-Infinity when none says). */
  const newestUpdate = (pulls: readonly GitHubPullRequest[]) =>
    pulls.reduce(
      (newest, pr) => Math.max(newest, Date.parse(pr.updatedAt) || Number.NEGATIVE_INFINITY),
      Number.NEGATIVE_INFINITY,
    );

  /**
   * Pull requests updated since the last read, into what is held: each replaces the one of its number, in the list of
   * its state now (an open one merged moves to the ended ones). The ended list keeps what it held until the next whole
   * read trims it to the Dashboard's window.
   */
  function mergeUpdatedPullRequests(listed: readonly GitHubPullRequest[]): void {
    // One copy of each, the first (the newest); none older than what is held (a late answer of an earlier list).
    const held = new Map([...pullRequests, ...closedPullRequests].map(pr => [pr.number, pr]));
    const firsts = new Map<number, GitHubPullRequest>();
    for (const pr of listed) if (!firsts.has(pr.number)) firsts.set(pr.number, pr);
    const updated = [...firsts.values()].filter(pr => {
      const before = held.get(pr.number);
      return !before || !(Date.parse(pr.updatedAt) < Date.parse(before.updatedAt));
    });
    if (updated.length === 0) return;
    const numbers = new Set(updated.map(pr => pr.number));
    const nowOpen = updated.filter(pr => pr.state === "open");
    const nowEnded = updated.filter(pr => pr.state !== "open");
    pullRequests = [...nowOpen, ...pullRequests.filter(pr => !numbers.has(pr.number))];
    closedPullRequests = [...nowEnded, ...closedPullRequests.filter(pr => !numbers.has(pr.number))];
    pullsNewest = Math.max(pullsNewest, newestUpdate(updated));
  }

  const sameSha = (sha: string) => (pr: GitHubPullRequest) => pr.headSha.toLowerCase() === sha.toLowerCase();

  return {
    fetch: fetchPullRequests,
    /** Whether a list was read for this repository since the last reset. */
    read: () => pullsRead,
    /** Forgets what it holds and stops a read on its way (a reset, another repository). */
    reset: () => {
      pullsRequest?.abort();
      pullsRequest = null;
      pullRequests = [];
      closedPullRequests = [];
      pullsRead = false;
      pullsWholeAt = null;
      pullsNewest = Number.NEGATIVE_INFINITY;
    },
    /** The open pull requests whose branch points at this commit, by number. Not reactive: the adapter makes it so. */
    openAt: (sha: string): GitHubPullRequest[] => pullRequests.filter(sameSha(sha)).sort((a, b) => a.number - b.number),
    /** The merged or closed ones whose branch pointed at this commit, last ended first. Not reactive. */
    closedAt: (sha: string): GitHubPullRequest[] =>
      closedPullRequests.filter(sameSha(sha)).sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? "")),
    /** Every pull request it holds, open and recently ended: the Dashboard's events. Not reactive. */
    held: (): GitHubPullRequest[] => [...pullRequests, ...closedPullRequests],
  };
}
