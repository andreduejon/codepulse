/**
 * Sonar's Issues tab, shaped as Snyk's Vulnerabilities: Reload, `Copy issues as JSON` (the issues the filter keeps, for
 * a reader or an LLM), Group by (severity, quality, file) and a filter, then the open issues of each of the commit's
 * analyses as a tree. An issue opens to where it is and what it is. Sonar keeps issues only for a branch's newest
 * analysis: an older one says so. `o` opens an issue, or a project's issues, on the server.
 */

import type { Renderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack } from "solid-js";
import { hasSeveralProjects, latestAnalyses, sonarRunName } from "../../../core/sonar/commit-data";
import type { SonarService } from "../../../core/sonar/service";
import type { SonarAnalysis, SonarCommitData } from "../../../core/sonar/types";
import { sonarIssuePage } from "../../../core/sonar/values";
import type { DetailMemory } from "../../components/detail-memory";
import type { DetailNavRef } from "../../components/detail-types";
import { useClipboard } from "../../hooks/use-clipboard";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatRelativeDate } from "../../utils/date";
import { useDetailTree } from "../shared/detail-tree";
import { type RowShortcut, useOpenRowShortcut } from "../shared/open-row";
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
import { controlsOf } from "./tab-props";
import { treeRows } from "./tree";
import { SonarTreeRow, SonarTreeText } from "./tree-row";

export interface SonarIssuesTabProps {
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
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorAction: (action: string | null) => void;
  setDetailCursorIndex: (idx: number) => void;
  setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
  /** Keeps the grouping, the filter and what was opened while the tab is not shown. */
  memory?: DetailMemory;
}

const RELOAD = "reload";
/** An analysis whose issues aren't known yet, with nothing reading them (Sonar not asked yet, or unreachable). */
const UNKNOWN_NOTE = "Its issues aren't read yet. Reload commit reads them.";
/** The same while Sonar can't be asked (the reason shows above the tabs). */
const UNKNOWN_UNAVAILABLE = "Its issues aren't read yet.";
/** The columns a wrapped message takes when the panel's width isn't known. */
const DEFAULT_WIDTH = 56;
/** A group without issues (none read, none beyond): muted, and no cursor stop. */
const isEmptyGroup = (line: IssueLine) => line.kind === "group" && line.count === 0 && !line.of;
const COPY = "copyJson";
const GROUP_BY = "groupBy";
const FILTER = "filter";

/** What the tab keeps per commit. */
interface IssuesMemory {
  sha: string | null;
  groupBy: IssuesGroupBy;
  query: string;
  toggled: Set<string>;
}

export function SonarIssuesTab(props: Readonly<SonarIssuesTabProps>) {
  const t = useT();
  const { copiedId, copyToClipboard } = useClipboard();
  const data = () => props.getCommitData(props.sha);
  const analyses = () => latestAnalyses(data()?.analyses ?? []);
  const reloadEnabled = () => !props.unavailableReason;
  /**
   * The commit Reload commit runs for: it reads the branches, then the newest analysis's issues, busy until both are
   * done. Another commit shown meanwhile is neither busy nor read again.
   */
  const [reloadingSha, setReloadingSha] = createSignal<string | null>(null);
  const reloadBusy = () => !!props.loading || reloadingSha() === props.sha;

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

  const kept =
    props.memory?.("issues", (): IssuesMemory => ({ sha: null, groupBy: "severity", query: "", toggled: new Set() })) ??
    ({ sha: null, groupBy: "severity", query: "", toggled: new Set() } as IssuesMemory);
  const sameCommit = kept.sha === untrack(() => props.sha);
  const [groupBy, setGroupBy] = createSignal<IssuesGroupBy>(sameCommit ? kept.groupBy : "severity");
  const [toggled, setToggled] = createSignal<Set<string>>(sameCommit ? kept.toggled : new Set());
  const toggle = (key: string) => {
    const next = new Set(toggled());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    kept.toggled = next;
    setToggled(next);
  };

  /** The states of the analyses shown: one replaced since (the commit analysed again) counts no more. */
  const shownStates = () => analyses().flatMap(analysis => states().get(analysis.key) ?? []);
  const hasIssues = () => shownStates().some(state => state.kind === "issues");
  const base = () => (reloadEnabled() ? 1 : 0);
  const controls = controlsOf(props, reloadBusy, () => !reloadEnabled());
  const filter = useTabFilter(controls, () => base() + 2, hasIssues);
  if (sameCommit && kept.query) filter.setQuery(kept.query);
  // Another commit starts from the defaults.
  createEffect(() => {
    if (kept.sha === props.sha) return;
    kept.sha = props.sha;
    kept.toggled = new Set();
    kept.groupBy = "severity";
    kept.query = "";
    setToggled(kept.toggled);
    setGroupBy("severity");
    filter.reset();
  });
  createEffect(() => {
    kept.query = filter.query();
    kept.groupBy = groupBy();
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
      .filter(row => row.value.kind !== "note" && !isEmptyGroup(row.value))
      .map(row => row.key),
  ]);
  const indexOf = (key: string) => keys().indexOf(key);
  const current = () => {
    const key = keys()[props.detailCursorIndex()];
    return key === RELOAD || key === COPY || key === GROUP_BY || key === FILTER
      ? key
      : rows().find(row => row.key === key);
  };

  /** Reload commit: every branch read again, then the newest analysis's issues (triaged in Sonar meanwhile). */
  const reload = async () => {
    const sha = props.sha;
    setReloadingSha(sha);
    try {
      await props.fetchCommitData?.(sha, true);
      if (untrack(() => props.sha) !== sha) return;
      await Promise.all(untrack(analyses).map(analysis => ask(analysis, true)));
    } finally {
      if (untrack(reloadingSha) === sha) setReloadingSha(null);
    }
  };

  const activate = () => {
    const row = current();
    if (row === RELOAD) {
      if (reloadEnabled() && !reloadBusy()) void reload();
    } else if (row === COPY) copyToClipboard(issuesJson(props.sha, data(), states(), filter.query()), COPY);
    else if (row === GROUP_BY) {
      const next = ISSUES_GROUP_BY[(ISSUES_GROUP_BY.indexOf(groupBy()) + 1) % ISSUES_GROUP_BY.length];
      if (next) setGroupBy(next);
    } else if (row === FILTER) filter.start();
    else if (row?.value.kind === "field") copyToClipboard(row.value.copy, row.key);
    else if (row && row.open !== null) toggle(row.key);
    return false;
  };
  const tabRows = useTabRows(controls, activate, RELOAD);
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
      const filter = row.value.kind === "group" ? row.value.filter : {};
      return analysis?.sonarBranch
        ? sonarIssuePage(props.server(), analysis.project, null, analysis.sonarBranch, filter)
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
    else if (row === COPY) props.setDetailCursorAction("copy");
    else if (row === GROUP_BY) props.setDetailCursorAction("switch");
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
    const read = shownStates().flatMap(state => (state.kind === "issues" ? [state.issues] : []));
    const listed = read.reduce((sum, issues) => sum + issues.issues.length, 0);
    const total = read.reduce((sum, issues) => sum + issues.total, 0);
    const kept = read.reduce((sum, issues) => sum + filterIssues(issues.issues, filter.query()).length, 0);
    const of = total > listed ? `${listed} of ${total}` : `${listed}`;
    return filter.query().trim() ? `${kept}/${of}` : of;
  };

  const copiedMark = () => (
    <text selectable={!props.mouseEnabled} flexShrink={0} bg={t().primary} fg={t().background} wrapMode="none">
      {" ✓ copied "}
    </text>
  );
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
          right: copiedId() === key ? copiedMark() : undefined,
        };
      case "note":
        return { label: line.text, labelColor: line.tone === "error" ? t().error : muted() };
    }
  };

  const rowRef = (key: string) => (element: Renderable) => tree.ref(key)(element);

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
        rowRef={rowRef(RELOAD)}
      />
      <Show when={hasIssues()}>
        <TabControlRow
          rows={tabRows}
          id={COPY}
          index={indexOf(COPY)}
          label="Copy issues as JSON"
          copied={copiedId() === COPY}
          mouseEnabled={props.mouseEnabled}
          rowRef={rowRef(COPY)}
        />
        <box height={1} />
        <TabControlRow
          rows={tabRows}
          id={GROUP_BY}
          index={indexOf(GROUP_BY)}
          label="Group by"
          value={groupBy()}
          mouseEnabled={props.mouseEnabled}
          rowRef={rowRef(GROUP_BY)}
        />
        <TabFilterRow
          filter={filter}
          selected={tabRows.cursored(indexOf(FILTER))}
          mouseEnabled={props.mouseEnabled}
          rowRef={rowRef(FILTER)}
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
                rowRef={rowRef(row.key)}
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
              rowRef={rowRef(row.key)}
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
