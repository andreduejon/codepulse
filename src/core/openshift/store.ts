/**
 * What OpenShift's service holds for the open repository: each commit's builds and live resources, the build list's
 * seeds, which commits the cache has and which are only shown from it, the live list, the warnings and Normal events
 * and which commit each is about, and the graph's badges worked out from them. Nothing here asks the cluster or the
 * cache: the service reads, this keeps.
 */

import type { GraphBadge } from "../provider-model";
import {
  commitDataFromCacheEntry,
  emptyGraphBadge,
  markUnlistedBuilds,
  mergeLiveIntoCommit,
  selectOpenShiftCandidateSHAs,
} from "./commit-data";
import { commitFailures, type OpenShiftFailure } from "./failures";
import { type OpenShiftCacheEntry, toCachedBuild } from "./merge";
import {
  applyOpenShiftWatchEvent,
  buildOpenShiftCommitMap,
  buildOpenShiftGraphBadges,
  buildOpenShiftNamespaceMarkers,
  isTerminalBuildStatus,
} from "./resources";
import type {
  OpenShiftCommitData,
  OpenShiftInventoryResult,
  OpenShiftListedInventory,
  OpenShiftResource,
} from "./types";
import {
  isAboutPresentResource,
  linkWarningsToCommits,
  mergeWarnings,
  type OpenShiftWarning,
  type OpenShiftWarningList,
  sameWarnings,
  warningsAbout,
} from "./warnings";

/** Whether two lists hold the same failures, each saying the same: nothing to redraw. */
const sameFailures = (a: readonly OpenShiftFailure[], b: readonly OpenShiftFailure[]) =>
  a.length === b.length && a.every((entry, i) => entry.id === b[i]?.id && entry.message === b[i]?.message);

/** A commit's finished builds, as the cache keeps them. */
export const terminalBuildsOf = (commit: OpenShiftCommitData | undefined) =>
  (commit?.namespaces ?? [])
    .flatMap(ns => ns.builds)
    .map(toCachedBuild)
    .filter((build): build is NonNullable<typeof build> => build !== null && isTerminalBuildStatus(build.status));

export function createOpenShiftStore() {
  const commits = new Map<string, OpenShiftCommitData>();
  const seeds = new Map<string, OpenShiftCommitData>();
  /** Commits in the cache at the last hydration: a refresh keeps them, also below the fetch depth. */
  const cachedSHAs = new Set<string>();
  /**
   * Older commits only shown from the cache. A refresh does not save them again (that would mark every one as used
   * for eviction); opening one makes it a commit the user works with, saved like before.
   */
  const shownFromCache = new Set<string>();
  const queriedSHAs = new Set<string>();
  let listed: OpenShiftListedInventory | null = null;
  /**
   * Each commit's warnings: the cached ones and every one read since. The cluster keeps an event for a few hours;
   * a commit keeps its warnings until the cache limit evicts it.
   */
  const warningsBySha = new Map<string, OpenShiftWarning[]>();
  /** The warnings the cluster listed last, linked again whenever the commits' resources change. */
  let listedWarnings: OpenShiftWarning[] = [];
  /** The Normal events the cluster listed last: shown with their commits while listed, never saved. */
  let listedNormal: OpenShiftWarning[] = [];
  /**
   * Each commit's Normal events. One keeps its commit while the cluster lists it, also once the pod it is about is
   * gone (then cached), as a warning does; it goes when the list no longer has it.
   */
  const normalBySha = new Map<string, OpenShiftWarning[]>();
  /** Namespaces whose events the token may not list, for the Events tab's notice. */
  let warningsDenied: string[] = [];
  /** Namespaces whose event list failed for another reason: their warnings are the ones listed before. */
  let warningsFailed: string[] = [];
  /**
   * The event uids each namespace's last list had. A saved warning missing from it is one OpenShift deleted: only the
   * cache has it. A list that failed leaves its namespace's entry as it was.
   */
  const listedIds = new Map<string, Set<string>>();

  /** Whether only the cache has the event: its namespace's last list didn't (or none was read yet). */
  const warningIsCached = (warning: OpenShiftWarning) => !(listedIds.get(warning.namespace)?.has(warning.id) ?? false);

  /** The live list's pods that ran a Build: no commit holds them, their Build's commit shows their events. */
  const buildPods = (): OpenShiftResource[] =>
    (listed?.resources ?? []).filter(
      resource =>
        resource.kind === "Pod" &&
        (!!resource.labels?.["openshift.io/build.name"] ||
          (resource.ownerReferences ?? []).some(owner => owner.kind === "Build")),
    );

  /**
   * Whether the commit still has what the warning is about. Known only once the live list loaded: before it, every
   * warning counts as present. `pods`: the live list's build pods, when the caller asks about many warnings at once.
   */
  function warningIsPresent(sha: string, warning: OpenShiftWarning, pods?: readonly OpenShiftResource[]): boolean {
    if (!listed) return true;
    if (isAboutPresentResource(warning, commits.get(sha.toLowerCase()), listed.controllers)) return true;
    // A build's pod is there while the live list has it.
    return (
      warning.kind === "Pod" &&
      (pods ?? buildPods()).some(
        pod =>
          pod.namespace === warning.namespace &&
          pod.name === warning.name &&
          (!warning.uid || !pod.uid || pod.uid === warning.uid),
      )
    );
  }

  /**
   * Links the listed warnings to the commits now held and attaches each commit's. The commits whose kept warnings
   * changed, to save: `used` ones as a use for eviction, `shown` ones (only shown from the cache) without.
   */
  function attachWarnings(): { used: string[]; shown: string[] } {
    const controllers = listed?.controllers ?? [];
    const pods = buildPods();
    const linked = linkWarningsToCommits(listedWarnings, commits, controllers, pods);
    const linkedNormal = linkWarningsToCommits(listedNormal, commits, controllers, pods);
    const changed: string[] = [];
    for (const [sha, incoming] of linked) {
      const kept = warningsBySha.get(sha) ?? [];
      const merged = mergeWarnings(kept, incoming);
      if (sameWarnings(kept, merged)) continue;
      warningsBySha.set(sha, merged);
      changed.push(sha);
    }
    const listedById = new Map(listedNormal.map(entry => [entry.id, entry]));
    for (const sha of commits.keys()) {
      const now = linkedNormal.get(sha) ?? [];
      const before = (normalBySha.get(sha) ?? []).flatMap(entry => listedById.get(entry.id) ?? []);
      const events = mergeWarnings(before, now);
      if (events.length > 0) normalBySha.set(sha, events);
      else normalBySha.delete(sha);
    }
    for (const [sha, commit] of commits) {
      const warnings = warningsBySha.get(sha);
      const listedEvents = normalBySha.get(sha);
      // The same events read again keep their list, so nothing that shows them redraws.
      const normalEvents =
        listedEvents && commit.normalEvents && sameWarnings(commit.normalEvents, listedEvents)
          ? commit.normalEvents
          : listedEvents;
      const found = commitFailures(commit, pods);
      const failures: OpenShiftFailure[] | undefined =
        found.length === 0
          ? undefined
          : commit.failures && sameFailures(commit.failures, found)
            ? commit.failures
            : found;
      if (commit.warnings !== warnings || commit.normalEvents !== normalEvents || commit.failures !== failures)
        commits.set(sha, { ...commit, warnings, normalEvents, failures });
    }
    // An older commit only shown from the cache keeps its new warnings too, without counting as a use for eviction.
    return {
      used: changed.filter(sha => !shownFromCache.has(sha)),
      shown: changed.filter(sha => shownFromCache.has(sha)),
    };
  }

  /**
   * The graph's badges: each commit's builds, resources and warnings (`(cached)` when the event or what it is about
   * is gone from the cluster), and what each namespace runs, from the whole live list, so a deployed commit below the
   * window is marked too.
   */
  function badges(namespaces: readonly string[]): Map<string, GraphBadge> {
    const pods = buildPods();
    const result = buildOpenShiftGraphBadges(
      commits,
      (sha, warning) => !warningIsPresent(sha, warning, pods) || warningIsCached(warning),
      (sha, event) => !warningIsPresent(sha, event, pods),
    );
    const markers = listed ? buildOpenShiftNamespaceMarkers(listed.resources, namespaces) : new Map();
    for (const [sha, marked] of markers) {
      const badge = result.get(sha);
      result.set(sha, { ...(badge ?? emptyGraphBadge(sha)), namespaces: marked });
    }
    return result;
  }

  /** What codepulse holds of a commit for its snapshot: its finished builds and its kept warnings. */
  const heldOf = (sha: string) => ({
    builds: terminalBuildsOf(commits.get(sha.toLowerCase())),
    warnings: warningsBySha.get(sha.toLowerCase()) ?? [],
  });

  /** Keeps what the cluster listed; the warnings are linked to commits when the commits are published. */
  function applyWarningList(namespaces: readonly string[], list: OpenShiftWarningList): void {
    warningsDenied = list.denied;
    warningsFailed = list.failed;
    const unanswered = new Set([...list.denied, ...list.failed]);
    // A namespace that did not answer keeps what it listed last, to link once what it is about shows.
    const keptOf = (entries: readonly OpenShiftWarning[]) => entries.filter(entry => unanswered.has(entry.namespace));
    listedWarnings = [...keptOf(listedWarnings), ...list.warnings];
    listedNormal = [...keptOf(listedNormal), ...(list.normal ?? [])];
    for (const namespace of namespaces) {
      if (unanswered.has(namespace)) continue;
      listedIds.set(
        namespace,
        new Set(list.warnings.filter(entry => entry.namespace === namespace).map(entry => entry.id)),
      );
    }
  }

  /** The live list's resources on the commits (`targets`, or every one held), each then counted as asked about. */
  function applyLive(live: OpenShiftListedInventory, targets?: ReadonlySet<string>): void {
    const seedResources = [...seeds.values()].flatMap(commit =>
      commit.namespaces.flatMap(ns => [...ns.builds, ...ns.imageStreamTags]),
    );
    const mapped = buildOpenShiftCommitMap([...seedResources, ...live.resources], live.controllers);
    for (const sha of targets ?? new Set(commits.keys())) {
      commits.set(sha, mergeLiveIntoCommit(commits.get(sha) ?? null, mapped.get(sha), sha, true));
      queriedSHAs.add(sha);
    }
  }

  /** A commit the build list has but no one held yet: held now. Whether it is held. */
  function adoptCommit(sha: string): boolean {
    const key = sha.toLowerCase();
    if (commits.has(key)) return true;
    const commit = seeds.get(key);
    if (!commit) return false;
    commits.set(key, mergeLiveIntoCommit(commit, undefined, key));
    return true;
  }

  /** The cache's commits, as last peeked: a refresh keeps them. */
  function noteCached(shas: Iterable<string>): void {
    cachedSHAs.clear();
    for (const sha of shas) cachedSHAs.add(sha.toLowerCase());
  }

  /**
   * A cached commit not held yet, with its builds and warnings. One outside the fetch window is only shown from the
   * cache. Whether it was taken.
   */
  function adoptCached(entry: OpenShiftCacheEntry, inWindow: boolean): boolean {
    const sha = entry.sha.toLowerCase();
    if (commits.has(sha)) return false;
    commits.set(sha, commitDataFromCacheEntry(entry));
    if (entry.warnings?.length) warningsBySha.set(sha, mergeWarnings(warningsBySha.get(sha) ?? [], entry.warnings));
    if (!inWindow) shownFromCache.add(sha);
    return true;
  }

  /**
   * What a build list may save: the commits in the window and those held (not only shown from the cache). With no
   * window yet (the graph is loading), what it lists, but never an older commit only shown from the cache.
   */
  function eligible(
    data: ReadonlyMap<string, OpenShiftCommitData>,
    window: ReadonlySet<string>,
  ): Map<string, OpenShiftCommitData> {
    const next = new Map<string, OpenShiftCommitData>();
    for (const [sha, commit] of data) {
      const key = sha.toLowerCase();
      if (window.has(key) || ((commits.has(sha) || commits.has(key)) && !shownFromCache.has(key)))
        next.set(sha, commit);
    }
    if (next.size > 0) return next;
    return new Map([...data].filter(([sha]) => !shownFromCache.has(sha.toLowerCase())));
  }

  /** A build list's commits become the seeds: what the cluster lists for each commit. */
  function takeSeeds(data: ReadonlyMap<string, OpenShiftCommitData>): void {
    seeds.clear();
    for (const [sha, commit] of data) seeds.set(sha.toLowerCase(), commit);
  }

  /** The commits that take the builds the cluster still lists for them: the window's and the cached older ones. */
  const candidates = (window: readonly string[]): Set<string> =>
    selectOpenShiftCandidateSHAs([...window, ...cachedSHAs], seeds.keys());

  /**
   * A build list settled: a commit neither in the window (`allowed`), a candidate, a seed nor in the cache is let go,
   * the candidates take the builds the cluster still lists for them, and in the commits it asked about (`asked`), a
   * build it no longer lists is marked pruned, unless its namespace failed to answer.
   */
  function settleBuildList(args: {
    candidates: ReadonlySet<string>;
    allowed: ReadonlySet<string>;
    asked: readonly string[];
    failures: OpenShiftInventoryResult["failures"];
  }): void {
    for (const sha of [...commits.keys()]) {
      if (args.allowed.has(sha.toLowerCase()) || args.candidates.has(sha) || seeds.has(sha)) continue;
      if (cachedSHAs.has(sha.toLowerCase())) continue;
      commits.delete(sha);
      warningsBySha.delete(sha);
      normalBySha.delete(sha);
    }
    for (const sha of args.candidates) {
      const commit = seeds.get(sha);
      if (commit) commits.set(sha, mergeLiveIntoCommit(commit, commits.get(sha), sha));
    }
    const failedNamespaces = new Set(
      args.failures.filter(failure => failure.kind === "Build").map(failure => failure.namespace),
    );
    for (const sha of args.asked.map(entry => entry.toLowerCase())) {
      const commit = commits.get(sha);
      if (!commit) continue;
      const listedBuilds = new Set(
        (seeds.get(sha)?.namespaces ?? []).flatMap(ns => ns.builds.filter(b => !b.cacheOnly).map(b => b.id)),
      );
      commits.set(sha, markUnlistedBuilds(commit, listedBuilds, failedNamespaces));
    }
  }

  return {
    /** A commit's builds and resources, or null. */
    commit: (sha: string) => commits.get(sha.toLowerCase()) ?? null,
    /** Every commit held, by its lower-case hash. */
    commitShas: () => [...commits.keys()],
    has: (sha: string) => commits.has(sha.toLowerCase()),
    isShownFromCache: (sha: string) => shownFromCache.has(sha.toLowerCase()),
    /** Opened: a commit the user works with, saved like one in the window. */
    useCommit: (sha: string) => shownFromCache.delete(sha.toLowerCase()),
    queriedSHAs: queriedSHAs as ReadonlySet<string>,
    /** The live list, to read: it changes only through `setListed` and `applyWatchEvent`. */
    listed: (): Readonly<OpenShiftListedInventory> | null => listed,
    setListed: (next: OpenShiftListedInventory | null) => {
      listed = next;
    },
    /** A watch's event, taken into the live list; ignored while there is none. */
    applyWatchEvent: (
      event: Parameters<typeof applyOpenShiftWatchEvent>[1],
      annotationKey: string,
    ): ReturnType<typeof applyOpenShiftWatchEvent> =>
      listed ? applyOpenShiftWatchEvent(listed, event, annotationKey) : "ignored",
    warningIsCached,
    warningIsPresent,
    attachWarnings,
    badges,
    heldOf,
    applyWarningList,
    applyLive,
    adoptCommit,
    noteCached,
    adoptCached,
    eligible,
    takeSeeds,
    candidates,
    settleBuildList,
    /** Every build and saved warning held, shaped like cache entries. */
    heldEntries: (): OpenShiftCacheEntry[] =>
      [...commits].map(([sha, commit]) => ({
        sha: commit.sha,
        builds: commit.namespaces
          .flatMap(namespace => namespace.builds)
          .map(toCachedBuild)
          .filter(build => build !== null),
        warnings: warningsBySha.get(sha) ?? [],
      })),
    /** Every warning kept about a resource, newest first. */
    warningsAboutResource: (resource: OpenShiftResource): OpenShiftWarning[] =>
      mergeWarnings(
        [],
        [...warningsBySha.values()].flatMap(list => warningsAbout(resource, list)),
      ),
    warningsDenied: (): readonly string[] => warningsDenied,
    warningsFailed: (): readonly string[] => warningsFailed,
    clear: () => {
      commits.clear();
      seeds.clear();
      cachedSHAs.clear();
      shownFromCache.clear();
      listed = null;
      warningsBySha.clear();
      listedWarnings = [];
      listedNormal = [];
      normalBySha.clear();
      warningsDenied = [];
      warningsFailed = [];
      listedIds.clear();
      queriedSHAs.clear();
    },
  };
}

export type OpenShiftStore = ReturnType<typeof createOpenShiftStore>;
