import type { MouseEvent } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";
import type { OpenShiftCommitData, OpenShiftResource } from "../../../core/openshift/types";
import type { OpenShiftWarning } from "../../../core/openshift/warnings";
import { useHoverTip } from "../../components/hover-tip";
import { ScrollingLabel } from "../../components/scrolling-label";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { statusIcon } from "../../utils/status-icon";
import { ProviderActionRow, ProviderSummaryRow, useDetailRowMouse } from "../shared/detail-rows";
import { type DetailTabNavProps, toggleInSet, useDetailTree } from "../shared/detail-tree";
import { useOpenRowShortcut } from "../shared/open-row";
import { openShiftConsoleUrl } from "./console";
import { openShiftStatusColor } from "./graph-columns";
import { OPENSHIFT_WARNING_WORDS, openShiftStatusWord } from "./legend";
import {
  followNamespaces,
  groupedImageStreams,
  imageStreamParts,
  namespaceKey,
  namespaceResources,
  newNamespaceMemory,
  RESOURCE_GROUPS,
  resourceAction,
  resourceItemKey,
  resourceItems,
  resourceKey,
  resourceTail,
  shownNamespaces,
  statusCategory,
  targetKey,
  warnedIds,
} from "./resources-model";

export interface OpenShiftDetailTabProps extends DetailTabNavProps {
  sha: string;
  getCommitData: (sha: string) => OpenShiftCommitData | null;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  isLoading?: (sha: string) => boolean;
  liveAge?: () => string;
  onOpenResource?: (resource: OpenShiftResource) => void;
  unavailableReason?: string | null;
  liveUnavailable?: boolean;
  loading?: boolean;
  /** Web console URL from the settings; `o` opens the namespace or resource there when it is set. */
  consoleUrl?: () => string;
  /** The resource the tab is shown for (the dashboard's event: a build), marked, with the tab's focus starting on it. */
  targetResourceId?: string;
  targetColor?: string;
  /** Whether only the cache has a warning: OpenShift deleted it, so it no longer gives its resource `!`. */
  isCached?: (warning: OpenShiftWarning) => boolean;
}

export function OpenShiftDetailTab(props: Readonly<OpenShiftDetailTabProps>) {
  const t = useT();
  /** A mark or `!` under the mouse: what it means, in the legend's words. */
  const hoverTip = useHoverTip();
  const data = () => props.getCommitData(props.sha);
  const commitLoading = () => props.isLoading?.(props.sha) ?? false;
  const reloadBusy = () => commitLoading() || !!props.loading;
  const liveUnavailable = () => !!props.liveUnavailable;
  // An expired token only stops automatic fetches (below); Reload commit stays available as the explicit retry.
  const reloadEnabled = () => !props.unavailableReason;
  // The open namespaces of one commit, and the ones it had: kept in the memory, so coming back is no new commit.
  const kept = props.memory?.("namespaces", newNamespaceMemory) ?? newNamespaceMemory();
  const [expandedNamespaces, setExpandedNamespaces] = createSignal<Set<string>>(
    kept.sha === untrack(() => props.sha) ? kept.expanded : new Set(),
  );

  const namespaces = createMemo(() => shownNamespaces(data()));
  const resources = createMemo(() => namespaces().flatMap(namespaceResources));
  /** The resources OpenShift still warns about, by id: they get `!`. What it said is in the Events tab. */
  const warned = createMemo(() => warnedIds(resources(), data()?.warnings ?? [], props.isCached ?? (() => false)));

  const flatItems = createMemo(() =>
    resourceItems({ namespaces: namespaces(), expanded: expandedNamespaces(), reload: reloadEnabled() }),
  );
  const indexByKey = createMemo(() => new Map(flatItems().map((item, i) => [resourceItemKey(item), i])));
  const indexOf = (key: string) => indexByKey().get(key) ?? -1;
  const isCursoredKey = (key: string) => {
    const idx = indexOf(key);
    return idx >= 0 && props.detailFocused() && props.detailCursorIndex() === idx;
  };

  const toggleNamespace = (namespace: string) => {
    setExpandedNamespaces(prev => toggleInSet(prev, namespace));
    kept.expanded = expandedNamespaces();
  };

  // A new commit opens every namespace with the cursor on top. Live updates for the same commit keep the
  // user's open/closed choices (new namespaces open) and keep the cursor on the same row.
  createEffect(() => {
    const sha = props.sha;
    if (props.unavailableReason || liveUnavailable() || commitLoading() || data()?.liveFetched) return;
    void props.fetchCommitData?.(sha);
  });

  // Must run before useDetailTree(followKey) so commit switches reset cursor to 0 before key-tracking runs.
  createEffect(() => {
    const names = namespaces().map(ns => ns.namespace);
    const before = untrack(expandedNamespaces);
    const step = followNamespaces(kept, props.sha, names, before);
    if (step.expanded !== before) setExpandedNamespaces(step.expanded);
    if (step.newCommit) props.setDetailCursorIndex(0);
  });

  const activateCurrentItem = () => {
    const item = flatItems()[props.detailCursorIndex()];
    if (!item) return false;
    if (item.kind === "reload") {
      if (reloadEnabled() && !reloadBusy()) void props.fetchCommitData?.(props.sha, true);
    } else if (item.kind === "namespace") toggleNamespace(item.namespace);
    else props.onOpenResource?.(item.resource);
    return false;
  };

  const rows = useDetailRowMouse({
    mouseEnabled: () => props.mouseEnabled,
    onMouseFocus: props.onMouseFocus,
    setDetailCursorIndex: props.setDetailCursorIndex,
    activate: activateCurrentItem,
    inert: key => key === "reload" && (!reloadEnabled() || reloadBusy()),
  });
  const { mouseRow, hoverBg } = rows;

  const tree = useDetailTree({
    navRef: props.navRef,
    keys: () => flatItems().map(resourceItemKey),
    activate: activateCurrentItem,
    detailCursorIndex: props.detailCursorIndex,
    setDetailCursorIndex: props.setDetailCursorIndex,
    followKey: true,
  });

  useOpenRowShortcut({
    navRef: props.navRef,
    detailFocused: props.detailFocused,
    url: () => {
      const item = flatItems()[props.detailCursorIndex()];
      const consoleUrl = props.consoleUrl?.() ?? "";
      if (item?.kind === "namespace") return openShiftConsoleUrl(consoleUrl, { namespace: item.namespace });
      if (item?.kind === "resource")
        return openShiftConsoleUrl(consoleUrl, { namespace: item.resource.namespace, resource: item.resource });
      return null;
    },
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });

  createEffect(() =>
    props.setDetailCursorAction(
      props.detailFocused()
        ? resourceAction(flatItems()[props.detailCursorIndex()], {
            reload: reloadEnabled() && !reloadBusy(),
            loaded: !!data(),
            expanded: expandedNamespaces(),
          })
        : null,
    ),
  );

  const targetFocus = props.memory?.("targetFocus", () => ({ key: null as string | null })) ?? { key: null };
  createEffect(() => {
    const id = props.targetResourceId;
    if (!id || !props.detailFocused()) return;
    const key = `${props.sha}\u0000${id}`;
    if (targetFocus.key === key) return;
    const idx = indexOf(targetKey(id));
    if (idx < 0) return;
    targetFocus.key = key;
    props.setDetailCursorIndex(idx);
    props.navRef?.scrollToCursor?.();
  });

  const renderResourceRow = (resource: OpenShiftResource, lead: string, connector: string) => {
    const key = resourceKey(resource);
    const isCursored = () => isCursoredKey(key);
    const textColor = () =>
      isCursored()
        ? t().accent
        : resource.id === props.targetResourceId && props.targetColor
          ? props.targetColor
          : resource.cacheOnly
            ? t().foregroundMuted
            : t().foreground;
    return (
      <box
        {...mouseRow(key, () => indexOf(key))}
        ref={tree.ref(key)}
        flexDirection="row"
        width="100%"
        backgroundColor={isCursored() ? t().backgroundElementActive : hoverBg(key)}
      >
        <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
          {lead}
          {connector}
        </text>
        <ScrollingLabel
          selectable={!props.mouseEnabled}
          text={resource.kind === "ImageStreamTag" ? imageStreamParts(resource).tag : resource.name}
          tail={resourceTail(resource)}
          tailFg={t().foregroundMuted}
          active={isCursored()}
          fg={textColor()}
          grow={false}
        />
        <box flexGrow={1} />
        <Show when={warned()}>
          {set => (
            <text
              selectable={!props.mouseEnabled}
              flexShrink={0}
              width={2}
              wrapMode="none"
              fg={t().warning}
              onMouseOver={(event: MouseEvent) =>
                hoverTip(event.target, set().has(resource.id) ? { text: OPENSHIFT_WARNING_WORDS } : null)
              }
              onMouseOut={() => hoverTip(null)}
            >
              {set().has(resource.id) ? " !" : "  "}
            </text>
          )}
        </Show>
        <text
          selectable={!props.mouseEnabled}
          flexShrink={0}
          width={2}
          wrapMode="none"
          fg={openShiftStatusColor(t(), resource.status)}
          onMouseOver={(event: MouseEvent) =>
            hoverTip(event.target, { text: openShiftStatusWord(statusCategory(resource.status)) })
          }
          onMouseOut={() => hoverTip(null)}
        >
          {statusIcon(statusCategory(resource.status)).padStart(2)}
        </text>
      </box>
    );
  };

  return (
    <box flexDirection="column" width="100%">
      <ProviderActionRow
        label={data() ? "Reload commit" : "Load commit"}
        status={liveUnavailable() ? "" : reloadBusy() ? BUSY.fetchingResources : (props.liveAge?.() ?? "")}
        disabled={!reloadEnabled()}
        cursored={isCursoredKey("reload")}
        mouseEnabled={props.mouseEnabled}
        rows={rows}
        rowKey="reload"
        index={() => indexOf("reload")}
        rowRef={tree.ref("reload")}
      />
      <Show when={!!data()}>
        <ProviderSummaryRow label="total resources" count={resources().length} />
      </Show>
      <Show when={resources().length > 0}>
        <box flexDirection="column" width="100%">
          <For each={namespaces()}>
            {(ns, nsIdx) => {
              const nsKey = namespaceKey(ns.namespace);
              const isNamespaceCursored = () => isCursoredKey(nsKey);
              const namespaceIsExpanded = () => expandedNamespaces().has(ns.namespace);
              const namespaceIsLast = () => nsIdx() === namespaces().length - 1;
              const childLead = () => (namespaceIsLast() ? "   " : "│  ");
              const nonEmptyGroups = () => RESOURCE_GROUPS.filter(g => ns[g.key].length > 0);
              const streams = () => groupedImageStreams(ns.imageStreamTags);

              return (
                <box flexDirection="column" width="100%">
                  <box
                    {...mouseRow(nsKey, () => indexOf(nsKey))}
                    ref={tree.ref(nsKey)}
                    flexDirection="row"
                    width="100%"
                    backgroundColor={isNamespaceCursored() ? t().backgroundElementActive : hoverBg(nsKey)}
                  >
                    <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                      {namespaceIsLast() ? "└─ " : "├─ "}
                    </text>
                    <text
                      selectable={!props.mouseEnabled}
                      flexShrink={0}
                      wrapMode="none"
                      fg={isNamespaceCursored() ? t().accent : t().foregroundMuted}
                    >
                      {namespaceIsExpanded() ? "▾ " : "▸ "}
                    </text>
                    <ScrollingLabel
                      selectable={!props.mouseEnabled}
                      text={ns.namespace}
                      active={isNamespaceCursored()}
                      fg={isNamespaceCursored() ? t().accent : t().foreground}
                    />
                    <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                      {String(namespaceResources(ns).length).padStart(3)}
                    </text>
                  </box>

                  <Show when={namespaceIsExpanded()}>
                    <For each={nonEmptyGroups()}>
                      {(group, groupIdx) => {
                        const groupIsLast = () =>
                          ns.imageStreamTags.length === 0 && groupIdx() === nonEmptyGroups().length - 1;
                        return (
                          <>
                            <box flexDirection="row" width="100%">
                              <text flexShrink={0} wrapMode="none" fg={t().border}>
                                {childLead()}
                                {groupIsLast() ? "└─ " : "├─ "}
                              </text>
                              <ScrollingLabel text={group.label} active={false} fg={t().foregroundMuted} />
                            </box>
                            <For each={ns[group.key]}>
                              {(resource, resourceIdx) =>
                                renderResourceRow(
                                  resource,
                                  `${childLead()}${groupIsLast() ? "   " : "│  "}`,
                                  resourceIdx() === ns[group.key].length - 1 ? "└─ " : "├─ ",
                                )
                              }
                            </For>
                          </>
                        );
                      }}
                    </For>

                    <Show when={ns.imageStreamTags.length > 0}>
                      <box flexDirection="row" width="100%">
                        <text flexShrink={0} wrapMode="none" fg={t().border}>
                          {childLead()}└─{" "}
                        </text>
                        <ScrollingLabel text="ImageStreams" active={false} fg={t().foregroundMuted} />
                      </box>
                      <For each={streams()}>
                        {(stream, streamIdx) => {
                          const streamIsLast = () => streamIdx() === streams().length - 1;
                          // ImageStreams is always the last group, so its children hang off blank space.
                          const streamLead = () => `${childLead()}   `;
                          return (
                            <box flexDirection="column" width="100%">
                              <box flexDirection="row" width="100%">
                                <text flexShrink={0} wrapMode="none" fg={t().border}>
                                  {streamLead()}
                                  {streamIsLast() ? "└─ " : "├─ "}
                                </text>
                                <ScrollingLabel text={stream.stream} active={false} fg={t().foregroundMuted} />
                              </box>
                              <For each={stream.tags}>
                                {(tag, tagIdx) =>
                                  renderResourceRow(
                                    tag,
                                    `${streamLead()}${streamIsLast() ? "   " : "│  "}`,
                                    tagIdx() === stream.tags.length - 1 ? "└─ " : "├─ ",
                                  )
                                }
                              </For>
                            </box>
                          );
                        }}
                      </For>
                    </Show>
                  </Show>
                </box>
              );
            }}
          </For>
        </box>
      </Show>
    </box>
  );
}
