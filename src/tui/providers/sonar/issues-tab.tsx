/**
 * Sonar's Issues tab, shaped as Snyk's Vulnerabilities: Reload, `Copy issues as JSON` (the issues the filter keeps, for
 * a reader or an AI assistant), Group by (severity, quality, file) and a filter, then the open issues of each of the
 * commit's analyses as a tree. An issue opens to where it is and what it is. Sonar keeps issues only for a branch's newest
 * analysis: an older one says so. `o` opens an issue, or a project's issues, on the server.
 */
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack } from "solid-js";
import { hasSeveralProjects, latestAnalyses, sonarRunName } from "../../../core/sonar/commit-data";
import { SONAR_ISSUES_COPY } from "../../../core/sonar/copies";
import type { SonarService } from "../../../core/sonar/service";
import type { SonarAnalysis, SonarCommitData } from "../../../core/sonar/types";
import { sonarIssuePage } from "../../../core/sonar/values";
import { CopiedBadge } from "../../components/copied-badge";
import { createRememberedSignal } from "../../hooks/detail-memory";
import { useClipboard } from "../../hooks/use-clipboard";
import { useCopyPrompt } from "../../hooks/use-copy-prompt";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatRelativeDate } from "../../utils/date";
import { type DetailTabNavProps, toggleInSet, useCommitReload, useDetailTree } from "../shared/detail-tree";
import { useOpenRowShortcut } from "../shared/open-row";
import { TabControlRow, TabFilterRow, useTabFilter, useTabRows } from "../shared/tab-controls";
import { sonarSeverityColor } from "./colors";
import {
  filterIssues,
  ISSUES_GROUP_BY,
  type IssueLine,
  type IssuesGroupBy,
  type IssuesState,
  issuesJson,
  issuesTree,
} from "./issues-model";
import { treeRows } from "./tree";
import { SonarTreeRow, SonarTreeText } from "./tree-row";

export interface SonarIssuesTabProps extends DetailTabNavProps {
  sha: string;
  getCommitData: (sha: string) => SonarCommitData | null;
  fetchIssues: SonarService["fetchIssues"];
  /** Read every branch again (`Reload commit`). */
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  /** The server, for a project's issues page. */
  server: () => string;
  /** How many projects are configured: with several, an analysis names its project before its branch. */
  projectCount?: () => number;
  unavailableReason?: string | null;
  loading?: boolean;
  contentWidth?: number;
}

const RELOAD = "reload";
const COPY = "copyJson";
const GROUP_BY = "groupBy";
const FILTER = "filter";
/** An analysis whose issues aren't known yet, with nothing reading them (Sonar not asked yet, or unreachable). */
const UNKNOWN_NOTE = "Its issues aren't read yet. Reload commit reads them.";
/** The same while Sonar can't be asked (the reason shows above the tabs). */
const UNKNOWN_UNAVAILABLE = "Its issues aren't read yet.";
/** The columns a wrapped message takes when the panel's width isn't known. */
const DEFAULT_WIDTH = 56;
/** A group without issues (none read, none beyond): muted, and no cursor stop. */
const isEmptyGroup = (line: IssueLine) => line.kind === "group" && line.count === 0 && !line.of;

export function SonarIssuesTab(props: Readonly<SonarIssuesTabProps>) {
  const t = useT();
  const { copiedId, copyToClipboard } = useClipboard();
  const addPrompt = useCopyPrompt();
  const data = () => props.getCommitData(props.sha);
  const analyses = () => latestAnalyses(data()?.analyses ?? []);
  const reloadEnabled = () => !props.unavailableReason;

  const [states, setStates] = createSignal<ReadonlyMap<string, IssuesState>>(new Map());
  // What it reads is for one commit: another commit stops it, and an answer for a commit no longer shown is dropped.
  let controller = new AbortController();
  onCleanup(() => controller.abort());
  /** An analysis's issues asked for, kept only if the tab still shows the commit it was asked for. */
  const ask = (analysis: SonarAnalysis, force = false) => {
    const { signal } = controller;
    const sha = untrack(() => props.sha);
    return props.fetchIssues(analysis, signal, force).then(result => {
      if (!signal.aborted && untrack(() => props.sha) === sha)
        setStates(previous => new Map(previous).set(analysis.key, result));
    });
  };

  // Each analysis's issues, read as the commit shows; asked again when the commit's data changes (a fetch read its
  // branch, a Reload) while not known or failed. Another commit starts over.
  let askedFor: string | null = null;
  createEffect(
    on(
      () => [props.sha, analyses()] as const,
      ([sha, list]) => {
        let held = untrack(states);
        if (sha !== askedFor) {
          askedFor = sha;
          controller.abort();
          controller = new AbortController();
          held = new Map();
          setStates(held);
        }
        for (const analysis of list) {
          const kind = held.get(analysis.key)?.kind;
          if (kind === "issues" || kind === "older" || kind === "loading") continue;
          setStates(previous => new Map(previous).set(analysis.key, { kind: "loading" }));
          void ask(analysis);
        }
      },
    ),
  );

  const sha = () => props.sha;
  const [groupBy, setGroupBy] = createRememberedSignal<IssuesGroupBy>(
    props.memory,
    "issues.groupBy",
    sha,
    () => "severity",
  );
  const [toggled, setToggled] = createRememberedSignal(props.memory, "issues.toggled", sha, () => new Set<string>());
  const keptQuery = props.memory?.("issues.query", () => ({ sha: null as string | null, query: "" })) ?? {
    sha: null,
    query: "",
  };
  /** The states of the analyses shown: one replaced since (the commit analysed again) counts no more. */
  const shownStates = () => analyses().flatMap(a => states().get(a.key) ?? []);
  const hasIssues = () => shownStates().some(s => s.kind === "issues");
  const base = () => (reloadEnabled() ? 1 : 0);
  const filter = useTabFilter(props, () => base() + 2, hasIssues);
  if (keptQuery.sha === untrack(sha) && keptQuery.query) filter.setQuery(keptQuery.query);
  // Another commit starts from the defaults.
  createEffect(() => {
    if (keptQuery.sha === props.sha) return;
    keptQuery.sha = props.sha;
    keptQuery.query = "";
    filter.reset();
  });
  createEffect(() => {
    keptQuery.query = filter.query();
  });

  const { busy: reloadBusy, reload } = useCommitReload({
    sha,
    fetchCommitData: props.fetchCommitData,
    loading: () => props.loading,
    unavailable: () => props.unavailableReason,
    afterReload: async () => {
      await Promise.all(untrack(analyses).map(a => ask(a, true)));
    },
  });

  const rows = createMemo(() =>
    treeRows(
      issuesTree(data(), states(), groupBy(), filter.query(), date => formatRelativeDate(date), {
        busy: BUSY.fetchingIssues,
        unknown: reloadBusy() ? BUSY.fetchingIssues : reloadEnabled() ? UNKNOWN_NOTE : UNKNOWN_UNAVAILABLE,
      }),
      toggled(),
    ),
  );
  /** The cursor's stops: Reload, then Copy, Group by and the filter once there are issues, then the tree's rows. */
  const keys = createMemo(() => [
    ...(reloadEnabled() ? [RELOAD] : []),
    ...(hasIssues() ? [COPY, GROUP_BY, FILTER] : []),
    ...rows()
      .filter(r => r.value.kind !== "note" && !isEmptyGroup(r.value))
      .map(r => r.key),
  ]);
  const indexOf = (key: string) => keys().indexOf(key);
  const current = () => {
    const key = keys()[props.detailCursorIndex()];
    return key === RELOAD || key === COPY || key === GROUP_BY || key === FILTER
      ? key
      : rows().find(row => row.key === key);
  };

  const activate = () => {
    const row = current();
    if (row === RELOAD) {
      if (reloadEnabled() && !reloadBusy()) void reload();
    } else if (row === COPY)
      copyToClipboard(addPrompt(SONAR_ISSUES_COPY, issuesJson(props.sha, data(), states(), filter.query())), COPY);
    else if (row === GROUP_BY) {
      const next = ISSUES_GROUP_BY[(ISSUES_GROUP_BY.indexOf(groupBy()) + 1) % ISSUES_GROUP_BY.length];
      if (next) setGroupBy(next);
    } else if (row === FILTER) filter.start();
    else if (row?.value.kind === "field") copyToClipboard(row.value.copy, row.key);
    else if (row && row.open !== null) setToggled(prev => toggleInSet(prev, row.key));
    return false;
  };
  const tabRows = useTabRows(props, activate, RELOAD, () => reloadBusy() || !reloadEnabled());
  const tree = useDetailTree({
    navRef: props.navRef,
    keys,
    activate,
    detailCursorIndex: props.detailCursorIndex,
    setDetailCursorIndex: props.setDetailCursorIndex,
    // Copy, Group by and the filter show once issues arrive: the cursor stays on its row.
    followKey: true,
  });
  useOpenRowShortcut({
    navRef: props.navRef,
    detailFocused: props.detailFocused,
    url: () => {
      const row = current();
      if (!row || typeof row === "string") return null;
      if (row.value.kind === "issue") return row.value.issue.url;
      // A project's own issues, or a group's: its severity's, quality's or file's.
      const analysis = row.value.kind === "project" || row.value.kind === "group" ? row.value.analysis : null;
      const groupFilter = row.value.kind === "group" ? row.value.filter : {};
      return analysis?.sonarBranch
        ? sonarIssuePage(props.server(), analysis.project, null, analysis.sonarBranch, groupFilter)
        : null;
    },
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });
  createEffect(() => {
    const row = current();
    if (!props.detailFocused() || !row) props.setDetailCursorAction(null);
    else if (row === FILTER) props.setDetailCursorAction(filter.editing() ? "done" : "filter");
    else if (row === RELOAD)
      props.setDetailCursorAction(reloadEnabled() && !reloadBusy() ? (data() ? "reload" : "load") : null);
    else if (row === COPY || row === GROUP_BY) props.setDetailCursorAction(row === COPY ? "copy" : "switch");
    else if (row.value.kind === "field") props.setDetailCursorAction("copy");
    else props.setDetailCursorAction(row.open === null ? null : row.open ? "collapse" : "expand");
  });

  const muted = () => t().foregroundMuted;
  const text = (value: string, fg: string) => (
    <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={fg}>
      {value}
    </text>
  );
  /**
   * The filter row's count: the issues read (of how many Sonar has, when it has more than are read), and with a filter
   * how many of those it keeps.
   */
  const shownTotal = () => {
    const read = shownStates().flatMap(s => (s.kind === "issues" ? [s.issues] : []));
    const listed = read.reduce((sum, i) => sum + i.issues.length, 0);
    const total = read.reduce((sum, i) => sum + i.total, 0);
    const kept = read.reduce((sum, i) => sum + filterIssues(i.issues, filter.query()).length, 0);
    const of = total > listed ? `${listed} of ${total}` : `${listed}`;
    return filter.query().trim() ? `${kept}/${of}` : of;
  };

  /** A row's label, its color and what stands on its right, by what it is. */
  const parts = (line: IssueLine, key: string) => {
    switch (line.kind) {
      case "project":
        return {
          label: sonarRunName(line.analysis, hasSeveralProjects(data(), props.projectCount?.() ?? 0)),
          right: line.total === null ? undefined : text(` ${line.shown}`, muted()),
        };
      case "group":
        // A group without issues is muted, as Snyk's empty severities; a severity's own in its color. Cut short at the
        // limit, a severity says how many Sonar has (`120 of 734`).
        return {
          label: line.label,
          tail: line.tail,
          labelColor: isEmptyGroup(line) ? muted() : line.severity ? sonarSeverityColor(t(), line.severity) : undefined,
          right: text(line.of ? ` ${line.count} of ${line.of}` : ` ${line.count}`, muted()),
        };
      case "issue":
        // Its severity's triangle last on the right, where its group doesn't say the severity.
        return {
          label: line.issue.message,
          right: line.mark ? text(" ▲", sonarSeverityColor(t(), line.issue.severity)) : undefined,
        };
      case "field":
        return {
          label: line.text,
          labelColor: muted(),
          right: copiedId() === key ? <CopiedBadge selectable={!props.mouseEnabled} /> : undefined,
        };
      case "note":
        return { label: line.text, labelColor: line.tone === "error" ? t().error : muted() };
    }
  };

  return (
    <box flexDirection="column" width="100%">
      {/* Muted while Sonar can't be asked, as the other providers' rows: no cursor stop then. */}
      <TabControlRow
        rows={tabRows}
        id={RELOAD}
        index={indexOf(RELOAD)}
        label={data() ? "Reload commit" : "Load commit"}
        status={reloadBusy() ? BUSY.fetchingAnalyses : undefined}
        disabled={reloadBusy() || !reloadEnabled()}
        mouseEnabled={props.mouseEnabled}
        rowRef={tree.ref(RELOAD)}
      />
      <Show when={hasIssues()}>
        <TabControlRow
          rows={tabRows}
          id={COPY}
          index={indexOf(COPY)}
          label={SONAR_ISSUES_COPY.label}
          copied={copiedId() === COPY}
          mouseEnabled={props.mouseEnabled}
          rowRef={tree.ref(COPY)}
        />
        <box height={1} />
        <TabControlRow
          rows={tabRows}
          id={GROUP_BY}
          index={indexOf(GROUP_BY)}
          label="Group by"
          value={groupBy()}
          mouseEnabled={props.mouseEnabled}
          rowRef={tree.ref(GROUP_BY)}
        />
        <TabFilterRow
          filter={filter}
          selected={tabRows.cursored(indexOf(FILTER))}
          mouseEnabled={props.mouseEnabled}
          rowRef={tree.ref(FILTER)}
          placeholder="Enter issue filter…"
        >
          {text(shownTotal(), muted())}
        </TabFilterRow>
        <box height={1} />
      </Show>
      <For each={rows()}>
        {row => {
          // A memo, so the elements it makes are made once, under the row: a label read from a mouse handler makes
          // none.
          const view = createMemo(() => parts(row.value, row.key));
          const value = row.value;
          // An issue's message whole, wrapped: its row is cut. A note too: the cursor never reaches it to scroll it.
          if ((value.kind === "field" && value.wrap) || value.kind === "note")
            return (
              <SonarTreeText
                rows={tabRows}
                row={row}
                index={indexOf(row.key)}
                rowRef={tree.ref(row.key)}
                mouseEnabled={props.mouseEnabled}
                text={value.text}
                width={props.contentWidth ?? DEFAULT_WIDTH}
                right={view().right}
                color={value.kind === "note" && value.tone === "error" ? t().error : undefined}
              />
            );
          return (
            <SonarTreeRow
              rows={tabRows}
              row={row}
              index={indexOf(row.key)}
              rowRef={tree.ref(row.key)}
              mouseEnabled={props.mouseEnabled}
              label={view().label}
              labelColor={view().labelColor}
              tail={"tail" in view() ? view().tail : undefined}
              right={view().right}
              inert={isEmptyGroup(value)}
            />
          );
        }}
      </For>
    </box>
  );
}
