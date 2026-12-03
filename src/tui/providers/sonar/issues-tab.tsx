/**
 * Sonar's Issues tab: the open issues of each of the commit's analyses, worst first, the triangle in its severity's
 * color, its file and line beside it. Sonar keeps issues only for a branch's newest analysis: an older one says so.
 * `o` opens an issue (or the project's issues) on the server.
 */

import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack } from "solid-js";
import type { SonarService } from "../../../core/sonar/service";
import type { SonarAnalysis, SonarCommitData, SonarIssue, SonarIssues } from "../../../core/sonar/types";
import { sonarIssuePage } from "../../../core/sonar/values";
import type { DetailNavRef } from "../../components/detail-types";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { ScrollingLabel, useDetailRowMouse } from "../shared/detail-rows";
import { useDetailTree } from "../shared/detail-tree";
import { type RowShortcut, useOpenRowShortcut } from "../shared/open-row";
import { sonarSeverityColor } from "./colors";

export interface SonarIssuesTabProps {
  sha: string;
  getCommitData: (sha: string) => SonarCommitData | null;
  fetchIssues: SonarService["fetchIssues"];
  /** The server, for the project's issues page. */
  server: () => string;
  /** Sonar can't be asked, or its last fetch failed: what the commit lacks is unknown, not none. */
  unknown?: boolean;
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorAction: (action: string | null) => void;
  setDetailCursorIndex: (idx: number) => void;
  setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
}

/** The issues past the ones read (Sonar's largest page): they are on the server. */
const issueLimitNote = (projectName: string, more: number) =>
  `${projectName}: ${more} more ${more === 1 ? "issue" : "issues"} on the server. Press o on the project to see them there.`;

type Loaded = { kind: "loading" } | Awaited<ReturnType<SonarService["fetchIssues"]>>;

/** A row of the tab: an analysis (its project and branch), or one of its issues. */
type Row = { key: string; analysis: SonarAnalysis; issue?: SonarIssue };

export function SonarIssuesTab(props: Readonly<SonarIssuesTabProps>) {
  const t = useT();
  const analyses = () => props.getCommitData(props.sha)?.analyses ?? [];
  const [loaded, setLoaded] = createSignal<ReadonlyMap<string, Loaded>>(new Map());

  // Each analysis's issues, read once each as the commit shows; a tab that goes stops what it still reads.
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  // Each time the commit's data changes (a fetch read its branch, a Reload): an analysis not known yet, or whose read
  // failed, is asked about again. One known (its issues, or older) stays.
  createEffect(
    on(analyses, list => {
      for (const analysis of list) {
        const held = untrack(loaded).get(analysis.key)?.kind;
        if (held === "issues" || held === "older" || held === "loading") continue;
        setLoaded(previous => new Map(previous).set(analysis.key, { kind: "loading" }));
        void props.fetchIssues(analysis, controller.signal).then(result => {
          if (!controller.signal.aborted) setLoaded(previous => new Map(previous).set(analysis.key, result));
        });
      }
    }),
  );

  const issuesOf = (analysis: SonarAnalysis): SonarIssues | null => {
    const result = loaded().get(analysis.key);
    return result?.kind === "issues" ? result.issues : null;
  };
  const rows = createMemo<Row[]>(() =>
    analyses().flatMap(analysis => [
      { key: analysis.key, analysis },
      ...(issuesOf(analysis)?.issues ?? []).map(issue => ({ key: `${analysis.key}:${issue.key}`, analysis, issue })),
    ]),
  );
  const keys = createMemo(() => rows().map(row => row.key));
  const indexOf = (key: string) => keys().indexOf(key);
  const cursored = (key: string) => props.detailFocused() && props.detailCursorIndex() === indexOf(key);
  const current = () => rows()[props.detailCursorIndex()];
  const urlOf = (row: Row | undefined) =>
    !row
      ? null
      : row.issue
        ? row.issue.url
        : row.analysis.sonarBranch !== null
          ? sonarIssuePage(props.server(), row.analysis.project, null, row.analysis.sonarBranch)
          : null;

  const activate = () => false;
  const mouse = useDetailRowMouse({
    mouseEnabled: () => props.mouseEnabled,
    onMouseFocus: props.onMouseFocus,
    setDetailCursorIndex: props.setDetailCursorIndex,
    activate,
  });
  const tree = useDetailTree({
    navRef: props.navRef,
    keys,
    activate,
    detailCursorIndex: props.detailCursorIndex,
    setDetailCursorIndex: props.setDetailCursorIndex,
  });
  useOpenRowShortcut({
    navRef: props.navRef,
    detailFocused: props.detailFocused,
    url: () => urlOf(current()),
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });
  createEffect(() => props.setDetailCursorAction(null));

  const muted = () => t().foregroundMuted;

  const statusOf = (analysis: SonarAnalysis) => {
    const result = loaded().get(analysis.key);
    if (!result || result.kind === "loading" || result.kind === "unknown") return BUSY.fetchingIssues;
    if (result.kind === "issues") return `${result.issues.total} open`;
    return "";
  };

  const renderRow = (row: Row) => {
    const issue = row.issue;
    if (!issue)
      return (
        <box flexDirection="column" width="100%">
          <box
            {...mouse.mouseRow(row.key, () => indexOf(row.key))}
            ref={tree.ref(row.key)}
            flexDirection="row"
            width="100%"
            backgroundColor={cursored(row.key) ? t().backgroundElementActive : mouse.hoverBg(row.key)}
          >
            <text
              flexGrow={1}
              flexShrink={1}
              wrapMode="none"
              truncate
              fg={cursored(row.key) ? t().accent : t().foreground}
            >
              {row.analysis.branch ? `${row.analysis.projectName} · ${row.analysis.branch}` : row.analysis.projectName}
            </text>
            <text flexShrink={0} wrapMode="none" fg={muted()}>
              {` ${statusOf(row.analysis)}`}
            </text>
          </box>
          <Show when={loaded().get(row.analysis.key)?.kind === "older"}>
            <text fg={muted()} wrapMode="word">
              Sonar keeps open issues only for a branch's newest analysis.
            </text>
          </Show>
          <Show
            when={(() => {
              const result = loaded().get(row.analysis.key);
              return result?.kind === "error" ? result.message : null;
            })()}
          >
            {message => (
              <text fg={t().error} wrapMode="word">
                {message()}
              </text>
            )}
          </Show>
        </box>
      );
    const place = issue.line === null ? issue.file : `${issue.file}:${issue.line}`;
    return (
      <box
        {...mouse.mouseRow(row.key, () => indexOf(row.key))}
        ref={tree.ref(row.key)}
        flexDirection="row"
        width="100%"
        backgroundColor={cursored(row.key) ? t().backgroundElementActive : mouse.hoverBg(row.key)}
      >
        <text flexShrink={0} wrapMode="none" fg={sonarSeverityColor(t(), issue.severity)}>
          {"  ▲ "}
        </text>
        <ScrollingLabel
          selectable={!props.mouseEnabled}
          text={issue.message}
          tail={`  ${place}`}
          tailFg={muted()}
          active={cursored(row.key)}
          fg={cursored(row.key) ? t().accent : t().foreground}
        />
      </box>
    );
  };

  const more = (analysis: SonarAnalysis) => {
    const issues = issuesOf(analysis);
    return issues && issues.total > issues.issues.length ? issues.total - issues.issues.length : 0;
  };

  return (
    <box flexDirection="column" width="100%">
      <For each={rows()}>{renderRow}</For>
      <For each={analyses().filter(analysis => more(analysis) > 0)}>
        {analysis => (
          <text fg={muted()} wrapMode="word">
            {issueLimitNote(analysis.projectName, more(analysis))}
          </text>
        )}
      </For>
      <Show when={analyses().length === 0 && !props.unknown}>
        <text fg={muted()} wrapMode="word">
          No analysis of this commit.
        </text>
      </Show>
    </box>
  );
}
