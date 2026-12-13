import { MouseButton, type ScrollBoxRenderable } from "@opentui/core";
import { type Accessor, createEffect, createMemo, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { CommitInfo } from "../../core/dashboard/load";
import { DETAIL_DEBOUNCE_MS } from "../../core/git/commit-detail";
import { useGit, useProviderSet } from "../context/ports";
import { useProviderModules } from "../context/provider-modules";
import type { DetailTab } from "../context/state";
import { markLegend } from "../dashboard/legend";
import { useScrollMore } from "../hooks/use-scroll-more";
import { useT } from "../hooks/use-t";
import type { TabNotice } from "../types/tab-notice";
import { formatDateTime } from "../utils/date";
import { sameList } from "../utils/same-list";
import { DashboardEventText } from "./dashboard-event-text";
import type { LegendItem } from "./detail-legend";
import { DetailNoticeAndLegend } from "./detail-panel";
import { cutTo, FitText } from "./fit-text";

/** How many commits the panel keeps once read. */
const KEPT_COMMITS = 100;

/** One of the selected event's provider tabs (Snyk has two). */
export interface DashboardDetailTab {
  id: DetailTab;
  label: string;
}

/**
 * The dashboard's side panel: the selected event, like the graph's details show the selected commit. What happened,
 * then its provider's own tab for its commit (runs, builds, resources, findings), as that provider's view shows it.
 * A commit, which has no provider tab, shows what the app's repository knows about it.
 */
export function DashboardDetail(
  props: Readonly<{
    event: Accessor<DashboardEvent | null>;
    appName: (path: string) => string;
    /** How an event's commit is read (tests); from the app's repository otherwise. */
    loadCommit?: (app: string, sha: string, signal?: AbortSignal) => Promise<CommitInfo | null>;
    /** The content's scrollbox, for the compact dialog's ↑/↓. */
    scrollboxRef?: (element: ScrollBoxRenderable) => void;
    /** The first row: the event's commit in its provider's view, with that provider's details. */
    onShowInGraph?: () => void;
    mouseEnabled?: () => boolean;
    /** The selected event's provider tabs; none for a commit. */
    tabs?: Accessor<readonly DashboardDetailTab[]>;
    activeTab?: Accessor<DetailTab | null>;
    /** The tab's rows have the keyboard (→ from the events). */
    focused?: Accessor<boolean>;
    onSelectTab?: (tab: DetailTab) => void;
    /** The tab's content for the event's commit: its provider's own tab, or Info (with the commit as Git reads it). */
    renderTab?: (event: Accessor<DashboardEvent>, tab: DetailTab, commit: Accessor<CommitInfo | null>) => JSX.Element;
    /** The legend below: the active tab's own, else the provider's. */
    legend?: () => readonly LegendItem[] | null;
    /** The active tab's notice, as in its provider's view (the namespaces whose events it lacks). */
    notice?: () => TabNotice | null;
    /** `✕` on the notice (and `:clear`). */
    onDismissNotice?: () => void;
    /** A click inside the panel gives it the keyboard. */
    onMouseFocus?: () => void;
    /** Off in a dialog: its footer says which way there is more. */
    moreMarker?: boolean;
  }>,
) {
  /** Git, through the app's port: the side panel reads the event's commit with it. */
  const git = useGit();
  /** Each provider's name and its events' legend. */
  const modules = useProviderModules();
  const providers = useProviderSet();
  const t = useT();
  const [actionHovered, setActionHovered] = createSignal(false);
  const scrollMore = useScrollMore();
  /** The commits read, the newest last: an event shown again shows its commit at once. */
  const commits = new Map<string, CommitInfo | null>();
  const [commit, setCommit] = createSignal<CommitInfo | null>(null);
  /** The read waiting for the cursor to rest, and the one running: another event stops both. */
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reading: AbortController | undefined;
  const stopReading = () => {
    clearTimeout(timer);
    reading?.abort();
    timer = reading = undefined;
  };
  onCleanup(stopReading);

  /** Only the Info view and the panel without tabs show the commit; a provider's tab doesn't read it. */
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
    // Like the graph's details: moving fast through the events starts no Git.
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
  // Built again on every j/k (the selected event's): the same tabs keep the ones drawn.
  const tabs = createMemo(() => (props.event() ? (props.tabs?.() ?? []) : []), undefined, {
    equals: sameList<DashboardDetailTab>((a, b) => a.id === b.id && a.label === b.label),
  });
  /**
   * The shown tab: only another tab builds its own content. Another event or commit (j/k, a warning's newest copy that
   * moved) reaches the tab through the event it reads, as a commit reaches the graph's tabs.
   */
  const tabKey = (): DetailTab | null => {
    const tab = props.activeTab?.();
    return props.renderTab && props.event() && tab ? tab : null;
  };
  const [hoveredTab, setHoveredTab] = createSignal<DetailTab | null>(null);

  return (
    <box flexDirection="column" flexGrow={1} width="100%">
      <Show
        when={tabs().length > 0}
        fallback={
          // One tab, drawn like the graph's detail tabs.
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
        {/* The provider's tabs, drawn and colored like the graph's detail tabs. */}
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
        ref={element => {
          props.scrollboxRef?.(element);
          scrollMore.attach(element);
        }}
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
                {/* The first row, like a provider tab's Reload commit: here, the way to the event's commit. */}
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
                {/* Without a tab, what happened follows; a tab's own first row (Reload commit) comes right after. */}
                <Show when={!props.renderTab}>
                  <box height={1} flexShrink={0} />
                </Show>
              </Show>
              {/* What happened, where no tab shows it: the tab opens and marks the event's own entry instead. */}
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
                {(tab: DetailTab) => props.renderTab?.(event, tab, commit)}
              </Show>
            </box>
          )}
        </Show>
      </scrollbox>
      <DetailNoticeAndLegend
        notice={props.notice?.()}
        legend={legend()}
        more={props.moreMarker === false ? "" : scrollMore.more()}
        mouseEnabled={props.mouseEnabled?.() ?? true}
        onDismissNotice={props.onDismissNotice}
      />
    </box>
  );
}

/**
 * A commit as Git reads it, in the order of the graph's Info tab: for one the graph doesn't hold (older than its pages,
 * outside its branch filter). With `facts`, the event's provider facts come first (the panel without tabs).
 */
export function DashboardCommitFields(
  props: Readonly<{ event: DashboardEvent; commit: CommitInfo | null; facts?: boolean }>,
) {
  const t = useT();
  const Field = (fieldProps: { label: string; children: string; wrap?: boolean; muted?: boolean }) => (
    <>
      <box height={1} />
      <text fg={t().accent} wrapMode="none">
        <strong>{fieldProps.label}</strong>
      </text>
      <Show
        when={fieldProps.wrap}
        fallback={
          <box flexDirection="row" width="100%">
            <FitText fg={fieldProps.muted ? t().foregroundMuted : t().foreground}>
              {width => cutTo(fieldProps.children, width)}
            </FitText>
          </box>
        }
      >
        <text fg={fieldProps.muted ? t().foregroundMuted : t().foreground} wrapMode="word">
          {fieldProps.children}
        </text>
      </Show>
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
