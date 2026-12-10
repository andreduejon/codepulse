import type { Component, JSX } from "solid-js";
import type { DiffTarget } from "../../../core/git/types";
import type { ProviderDetailView } from "../../../core/provider-model";
import type { DetailMemory } from "../../components/detail-memory";
import type { DetailNavRef } from "../../components/detail-types";
import type { ProviderStatus } from "../../context/state";
import type { MergePreview } from "../../graph/merge-preview";
import type { LegendItem } from "./detail-legend";
import type { RowShortcut } from "./open-row";

export interface ProviderDetailSource<TData> {
  getCommitData: (sha: string) => TData | null;
  readonly status?: ProviderStatus;
}

export interface DetailCursor {
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorAction: (action: string | null) => void;
  setDetailCursorIndex: (idx: number) => void;
  setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
}

export interface DetailEntryContext {
  readonly sha: string;
  readonly cursor: DetailCursor;
  readonly mouseEnabled?: boolean;
  readonly onMouseFocus?: () => void;
  readonly contentWidth?: number;
  /**
   * Why a provider cannot load: its status reason or, once that banner was dismissed, its own readiness check, so
   * closing a message never re-enables an action that cannot work. Null when it can.
   */
  unavailable: (view: ProviderDetailView, status: ProviderStatus | undefined) => string | null;
  memory: DetailMemory;
  readonly target?: string;
  readonly targetColor?: string;
  readonly onOpenDiff?: (target: DiffTarget) => void;
  readonly onMergePreview?: (preview: MergePreview | null) => void;
}

export interface ProviderDetailEntry<Source> {
  Tab: Component<{ source: Source; context: DetailEntryContext }>;
  legend?: (source: Source, sha: string) => readonly LegendItem[] | null;
  label?: (source: Source, sha: string) => string | null;
}

export interface DetailEntry<Source> {
  render: (source: Source, context: DetailEntryContext) => JSX.Element;
  legend: (source: Source, sha: string) => readonly LegendItem[] | null;
  label: (source: Source, sha: string) => string | null | undefined;
}

export function detailEntry<Source>(entry: ProviderDetailEntry<Source>): DetailEntry<Source> {
  return {
    render: (source, context) => {
      const Tab = entry.Tab;
      return <Tab source={source} context={context} />;
    },
    legend: (source, sha) => (entry.legend ? entry.legend(source, sha) : null),
    label: (source, sha) => entry.label?.(source, sha),
  };
}
