import { createEffect, createMemo, createSignal, type Setter } from "solid-js";
import { BANNER, displayBanner } from "../../core/banner";
import type { FastForwardResult } from "../../core/git/log";
import type { UIMessage } from "../components/message-box";
import { type AppActions, type AppState, providerIdle, providerStatusMessage } from "../context/state";
import { dashboardFetchMessage, type FetchError, fetchErrorKey } from "../dashboard/fetch-errors";
import { fastForwardMessage } from "../utils/fast-forward-message";
import { hasProviderNotice, isTabNoticeStatus, type TabNotice, tabNoticeFor } from "./app-tab-notice";
import type { ProviderHost } from "./providers";

export interface MessageCenter {
  screenMessage: () => UIMessage | null;
  tabNotice: () => TabNotice | null;
  setGitNotice: Setter<UIMessage | null>;
  showFastForward: (result: FastForwardResult, explicit: boolean) => void;
  forgetFastForward: () => void;
  clearScreenMessage: () => void;
  dismissTabNotice: () => void;
}

export function useMessageCenter(opts: {
  state: AppState;
  actions: AppActions;
  providers: Pick<ProviderHost, "backgroundErrors" | "tabNotice">;
}): MessageCenter {
  const { state, actions, providers } = opts;
  const names = state.providers.set;

  const [gitNotice, setGitNotice] = createSignal<UIMessage | null>(null);

  const dashboardErrors = createMemo<FetchError[]>(() => {
    const errors: FetchError[] = [];
    for (const { id } of names.definitions) {
      const status = state.providerStatusFor(id);
      if (status.kind === "error")
        errors.push({ source: names.displayName(id), message: displayBanner(status.message, status.message) });
    }
    // Work that failed in another view (a Snyk scan), unless the provider's status says the same already.
    for (const background of providers.backgroundErrors())
      if (!errors.some(error => error.source === background.source && error.message === background.message))
        errors.push({ source: background.source, message: background.message });
    return errors;
  });
  const [dismissedFetchErrors, setDismissedFetchErrors] = createSignal<ReadonlySet<string>>(new Set());
  createEffect(() => {
    const current = new Set(dashboardErrors().map(fetchErrorKey));
    setDismissedFetchErrors(dismissed => {
      const kept = [...dismissed].filter(key => current.has(key));
      return kept.length === dismissed.size ? dismissed : new Set(kept);
    });
  });

  const screenMessage = createMemo<UIMessage | null>(() => {
    const err = state.error();
    if (err) return { kind: "error" as const, source: "Git", message: displayBanner(err, BANNER.git.fetchFailed) };
    const notice = gitNotice();
    if (notice) return notice;

    const status = state.providerStatus();
    const message = providerStatusMessage(status);
    if (names.isProvider(state.activeProviderView()) && message && !isTabNoticeStatus(status))
      return {
        kind: status.kind === "error" || status.kind === "warning" ? status.kind : ("info" as const),
        source: names.displayName(state.activeProviderView()),
        message: displayBanner(message, message),
      };

    // The dashboard fetches for every provider: their failures, in one box.
    if (state.activeProviderView() === "dashboard") {
      const dismissed = dismissedFetchErrors();
      return dashboardFetchMessage(dashboardErrors().filter(error => !dismissed.has(fetchErrorKey(error))));
    }

    // Work keeps running in other views (Snyk's scans); a failure must not pass silently. The view's own problems come
    // first.
    const [background] = providers.backgroundErrors();
    return background ? { kind: "error" as const, source: background.source, message: background.message } : null;
  });

  const [dismissedTabNotices, setDismissedTabNotices] = createSignal<ReadonlySet<string>>(new Set());
  const tabNotice = createMemo<TabNotice | null>(() => {
    const view = state.activeProviderView();
    const hash = state.selectedCommit()?.hash ?? "";
    const tab = state.detailActiveTab();
    const notice = tabNoticeFor({
      view,
      source: names.displayName(view),
      status: state.providerStatus(),
      providerNotice: hasProviderNotice(hash, view, state.providers.set) ? providers.tabNotice(view, hash, tab) : null,
    });
    return notice && !dismissedTabNotices().has(notice.key) ? notice : null;
  });
  const dismissTabNotice = () => {
    const notice = tabNotice();
    if (!notice) return;
    if (notice.fromStatus) actions.setProviderStatus(state.activeProviderView(), providerIdle());
    else setDismissedTabNotices(keys => new Set([...keys, notice.key]));
  };

  /** Dismisses the banner: `:clear` (which also clears Debug and the tab notice) or its `✕`. */
  const clearScreenMessage = () => {
    if (state.activeProviderView() === "dashboard")
      setDismissedFetchErrors(dismissed => new Set([...dismissed, ...dashboardErrors().map(fetchErrorKey)]));
    actions.setError(null);
    setGitNotice(null);
    for (const background of providers.backgroundErrors()) background.dismiss();
    // Only a status the banner showed; a loading provider keeps its spinner.
    if (providerStatusMessage(state.providerStatus()))
      actions.setProviderStatus(state.activeProviderView(), providerIdle());
  };

  /**
   * The branches the last fetch left behind, so Auto fetch doesn't bring back a warning that was closed while nothing
   * changed. A mutable ref: it outlives the effects and timers that fetch.
   */
  const fastForwardNotice = { skipped: "" };
  const showFastForward = (result: FastForwardResult, explicit: boolean) => {
    const message = fastForwardMessage(result, explicit);
    const skipped = JSON.stringify(result.skipped);
    const repeated = skipped === fastForwardNotice.skipped;
    fastForwardNotice.skipped = result.skipped.length > 0 ? skipped : "";
    if (explicit) {
      setGitNotice(message);
      return;
    }
    // After f or Auto fetch: a warning shows once, and goes once every branch it named moved.
    if (!message) {
      if (gitNotice()?.kind === "warning" && gitNotice()?.source === "Git") setGitNotice(null);
      return;
    }
    if (!repeated) setGitNotice(message);
  };

  return {
    screenMessage,
    tabNotice,
    setGitNotice,
    showFastForward,
    forgetFastForward: () => {
      fastForwardNotice.skipped = "";
    },
    clearScreenMessage,
    dismissTabNotice,
  };
}
