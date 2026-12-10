import { MouseButton, type ScrollBoxRenderable } from "@opentui/core";
import { type Accessor, createEffect, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { CommitInfo } from "../../core/dashboard/load";
import { DETAIL_DEBOUNCE_MS } from "../../core/git/commit-detail";
import type { TabNotice } from "../app/app-tab-notice";
import { useGit } from "../context/git";
import { useProviderModules } from "../context/provider-modules";
import { useProviderSet } from "../context/providers";
import type { DetailTab } from "../context/state";
import { markLegend } from "../dashboard/legend";
import { useT } from "../hooks/use-t";
import type { LegendItem } from "../providers/shared/detail-legend";
import { formatDateTime } from "../utils/date";
import { DashboardEventText } from "./dashboard-event-text";
import { DetailNoticeAndLegend } from "./detail-panel";

const KEPT_COMMITS = 100;

export interface DashboardDetailTab {
  id: DetailTab;
  label: string;
}

export function DashboardDetail(
  props: Readonly<{
    event: Accessor<DashboardEvent | null>;
    appName: (path: string) => string;
    loadCommit?: (app: string, sha: string, signal?: AbortSignal) => Promise<CommitInfo | null>;
    scrollboxRef?: (element: ScrollBoxRenderable) => void;
    onShowInGraph?: () => void;
    mouseEnabled?: () => boolean;
    tabs?: Accessor<readonly DashboardDetailTab[]>;
    activeTab?: Accessor<DetailTab | null>;
    focused?: Accessor<boolean>;
    onSelectTab?: (tab: DetailTab) => void;
    renderTab?: (event: DashboardEvent, tab: DetailTab, commit: Accessor<CommitInfo | null>) => JSX.Element;
    legend?: () => readonly LegendItem[] | null;
    notice?: () => TabNotice | null;
    onDismissNotice?: () => void;
    onMouseFocus?: () => void;
  }>,
) {
  const git = useGit();
  const modules = useProviderModules();
  const providers = useProviderSet();
  const t = useT();
  const [actionHovered, setActionHovered] = createSignal(false);
  const commits = new Map<string, CommitInfo | null>();
  const [commit, setCommit] = createSignal<CommitInfo | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reading: AbortController | undefined;
  const stopReading = () => {
    clearTimeout(timer);
    reading?.abort();
    timer = reading = undefined;
  };
  onCleanup(stopReading);

  const showsCommit = () => {
    const tab = props.activeTab?.();
    return !props.renderTab || !tab || tab === "info";
  };
  createEffect(() => {
    const event = props.event();
    const shown = showsCommit();
    stopReading();
    setCommit(null);
    if (!event || !shown) return;
    const key = `${event.app}\u0000${event.sha}`;
    if (commits.has(key)) {
      setCommit(commits.get(key) ?? null);
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      const read = new AbortController();
      reading = read;
      void (props.loadCommit ?? git.getCommitInfo)(event.app, event.sha, read.signal)
        .catch(() => null)
        .then(info => {
          if (read.signal.aborted) return;
          reading = undefined;
          commits.set(key, info);
          if (commits.size > KEPT_COMMITS) commits.delete(commits.keys().next().value as string);
          setCommit(info);
        });
    }, DETAIL_DEBOUNCE_MS);
  });

  const legend = () => {
    const event = props.event();
    return !event ? null : props.legend ? props.legend() : markLegend(event.source, modules);
  };
  const tabs = () => (props.event() ? (props.tabs?.() ?? []) : []);
  const tabKey = (): string | null => {
    const event = props.event();
    const tab = props.activeTab?.();
    return props.renderTab && event && tab ? `${event.id}\u0000${event.sha}\u0000${tab}` : null;
  };
  const [hoveredTab, setHoveredTab] = createSignal<DetailTab | null>(null);

  return (
    <box flexDirection="column" flexGrow={1} width="100%">
      <Show
        when={tabs().length > 0}
        fallback={
          <box flexDirection="column" width="100%" flexShrink={0}>
            <box border={["top"]} borderStyle="single" borderColor={t().foregroundMuted} flexShrink={0} />
            <box flexDirection="row" justifyContent="center" flexShrink={0}>
              <text selectable={false} wrapMode="none" fg={t().foregroundMuted}>
                <strong>{props.event() ? providers.displayName(props.event()?.source ?? "git") : "Event"}</strong>
              </text>
            </box>
            <box border={["top"]} borderStyle="single" borderColor={t().border} flexShrink={0} />
          </box>
        }
      >
        <box flexDirection="row" width="100%" flexShrink={0}>
          <For each={tabs()}>
            {tab => {
              const active = () => props.activeTab?.() === tab.id;
              const focused = () => active() && !!props.focused?.();
              const hovered = () => props.mouseEnabled?.() !== false && hoveredTab() === tab.id;
              const line = () =>
                focused() ? t().accent : hovered() ? t().foreground : active() ? t().foregroundMuted : t().border;
              const label = () => (focused() ? t().accent : hovered() ? t().foreground : t().foregroundMuted);
              return (
                <box
                  flexGrow={1}
                  flexBasis={tab.label.length + 2}
                  flexDirection="column"
                  onMouseOver={() => setHoveredTab(tab.id)}
                  onMouseOut={() => setHoveredTab(null)}
                  onMouseDown={mouse => {
                    if (mouse.button !== MouseButton.LEFT || props.mouseEnabled?.() === false) return;
                    mouse.preventDefault();
                    props.onSelectTab?.(tab.id);
                  }}
                >
                  <box border={["top"]} borderStyle="single" borderColor={line()} flexShrink={0} />
                  <box flexDirection="row" justifyContent="center" flexShrink={0}>
                    <text selectable={false} wrapMode="none" fg={label()}>
                      {active() ? <strong>{tab.label}</strong> : tab.label}
                    </text>
                  </box>
                </box>
              );
            }}
          </For>
        </box>
        <box border={["top"]} borderStyle="single" borderColor={t().border} flexShrink={0} />
      </Show>
      <scrollbox
        ref={element => props.scrollboxRef?.(element)}
        flexGrow={1}
        scrollY
        scrollX={false}
        verticalScrollbarOptions={{ visible: false }}
      >
        <Show
          when={props.event()}
          fallback={
            <text fg={t().foregroundMuted} wrapMode="none">
              No event selected
            </text>
          }
        >
          {event => (
            <box flexDirection="column" width="100%">
              <Show when={props.onShowInGraph}>
                <box
                  flexDirection="row"
                  width="100%"
                  flexShrink={0}
                  backgroundColor={
                    actionHovered() && props.mouseEnabled?.() !== false ? t().backgroundElement : undefined
                  }
                  onMouseOver={() => setActionHovered(true)}
                  onMouseOut={() => setActionHovered(false)}
                  onMouseDown={mouse => {
                    if (mouse.button !== MouseButton.LEFT || props.mouseEnabled?.() === false) return;
                    mouse.preventDefault();
                    props.onShowInGraph?.();
                  }}
                >
                  <text flexGrow={1} fg={t().foreground} wrapMode="none">
                    {`Show in ${providers.displayName(event().source)}`}
                  </text>
                </box>
                <Show when={!props.renderTab}>
                  <box height={1} flexShrink={0} />
                </Show>
              </Show>
              <Show when={!props.renderTab}>
                <DashboardEventText event={event()} wrap bold />
                <box height={1} flexShrink={0} />
              </Show>
              <Show
                when={tabKey()}
                keyed
                fallback={
                  <>
                    <text fg={t().foregroundMuted} wrapMode="word">
                      {[event().branch, props.appName(event().app), formatDateTime(event().time)]
                        .filter(Boolean)
                        .join(" · ")}
                    </text>
                    <DashboardCommitFields event={event()} commit={commit()} facts />
                  </>
                }
              >
                {(_key: string) => {
                  const tab = props.activeTab?.();
                  const shown = props.event();
                  return tab && shown ? props.renderTab?.(shown, tab, commit) : null;
                }}
              </Show>
            </box>
          )}
        </Show>
      </scrollbox>
      <DetailNoticeAndLegend
        notice={props.notice?.()}
        legend={legend()}
        mouseEnabled={props.mouseEnabled?.() ?? true}
        onDismissNotice={props.onDismissNotice}
      />
    </box>
  );
}

export function DashboardCommitFields(
  props: Readonly<{ event: DashboardEvent; commit: CommitInfo | null; facts?: boolean }>,
) {
  const t = useT();
  const Field = (fieldProps: { label: string; children: JSX.Element; wrap?: boolean; muted?: boolean }) => (
    <>
      <box height={1} />
      <text fg={t().accent} wrapMode="none">
        <strong>{fieldProps.label}</strong>
      </text>
      <text
        fg={fieldProps.muted ? t().foregroundMuted : t().foreground}
        wrapMode={fieldProps.wrap ? "word" : "none"}
        truncate={!fieldProps.wrap}
      >
        {fieldProps.children}
      </text>
    </>
  );
  return (
    <>
      <Show when={props.facts}>
        <For each={props.event.facts ?? []}>
          {fact => (
            <Field label={fact.label} wrap={fact.label === "Reason"}>
              {fact.value}
            </Field>
          )}
        </For>
      </Show>
      <Field label="Commit">{props.event.sha}</Field>
      <Show when={props.commit}>
        {info => (
          <>
            <Field label="Author">{`${info().author} <${info().email}>`}</Field>
            <Field label="Date">{formatDateTime(info().date)}</Field>
            <Field label="Subject" wrap>
              {info().subject}
            </Field>
            <Show when={info().body}>
              <Field label="Body" wrap muted>
                {info().body}
              </Field>
            </Show>
          </>
        )}
      </Show>
    </>
  );
}
