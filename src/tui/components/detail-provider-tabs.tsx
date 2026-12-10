import { For, Show } from "solid-js";
import type { DiffTarget } from "../../core/git/types";
import type { ProviderDetailView } from "../../core/provider-model";
import { type DetailTab, type ProviderStatus, useAppState } from "../context/state";
import type { MergePreview } from "../graph/merge-preview";
import { NO_PROVIDER_DETAILS, type ProviderDetails } from "../providers/detail-entries";
import type { DetailEntryContext } from "../providers/shared/detail-entry";
import type { DetailMemory } from "./detail-memory";
import type { DetailNavRef, DetailViewProps } from "./detail-types";

export function ProviderTab(
  props: Readonly<{
    tab: DetailTab;
    sha: string;
    providers: ProviderDetails;
    navRef?: DetailNavRef;
    mouseEnabled?: boolean;
    onMouseFocus?: () => void;
    contentWidth?: number;
    memory: DetailMemory;
    target?: string;
    targetColor?: string;
    onOpenDiff?: (target: DiffTarget) => void;
    onMergePreview?: (preview: MergePreview | null) => void;
  }>,
) {
  const { state, actions } = useAppState();
  const context: DetailEntryContext = {
    get sha() {
      return props.sha;
    },
    cursor: {
      get navRef() {
        return props.navRef;
      },
      detailCursorIndex: () => state.detailCursorIndex(),
      detailFocused: () => state.detailFocused(),
      setDetailCursorAction: actions.setDetailCursorAction,
      setDetailCursorIndex: actions.setDetailCursorIndex,
      setDetailCursorShortcut: actions.setDetailCursorShortcut,
    },
    get mouseEnabled() {
      return props.mouseEnabled;
    },
    get onMouseFocus() {
      return props.onMouseFocus;
    },
    get contentWidth() {
      return props.contentWidth;
    },
    unavailable: (view: ProviderDetailView, status: ProviderStatus | undefined): string | null => {
      if (status?.kind === "unavailable") return status.message;
      state.providers.getVersion();
      return state.providers.get(view)?.isAvailable() === false ? "Setup incomplete." : null;
    },
    get memory() {
      return props.memory;
    },
    get target() {
      return props.target;
    },
    get targetColor() {
      return props.targetColor;
    },
    get onOpenDiff() {
      return props.onOpenDiff;
    },
    get onMergePreview() {
      return props.onMergePreview;
    },
  };
  return <>{props.providers.render(props.tab, context)}</>;
}

export function ProviderDetailTabs(
  props: Readonly<{
    view: DetailViewProps;
    sha: string;
    memory: DetailMemory;
  }>,
) {
  const { state, actions } = useAppState();
  const details = () => props.view.providers ?? NO_PROVIDER_DETAILS;
  return (
    <For each={details().tabs()}>
      {tab => (
        <Show when={state.detailActiveTab() === tab}>
          <ProviderTab
            tab={tab}
            sha={props.sha}
            providers={details()}
            navRef={props.view.navRef}
            mouseEnabled={props.view.mouseEnabled}
            onMouseFocus={props.view.onMouseFocus}
            contentWidth={props.view.contentWidth}
            memory={props.memory}
            onOpenDiff={props.view.onOpenDiff}
            onMergePreview={actions.setMergePreview}
            // The Dashboard event "Show in" jumped from: the cursor starts on its row.
            target={state.graphDetailTarget()?.sha === props.sha ? state.graphDetailTarget()?.entry : undefined}
          />
        </Show>
      )}
    </For>
  );
}
