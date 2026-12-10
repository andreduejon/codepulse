import { INFO_TAB, STASHES_TAB } from "../../core/app-state";
import type { Commit, CommitDetail, UncommittedDetail } from "../../core/git/types";
import { isUncommittedHash } from "../../core/git/types";
import type { ProviderView } from "../../core/provider-model";
import type { ProviderSet } from "../../core/provider-set";
import type { DetailTab } from "../context/state";
import { uiName } from "./ui-name";

interface TabAvailabilityInput {
  commit: Commit | null;
  uncommittedDetail: UncommittedDetail | null;
  commitDetail: CommitDetail | null;
  stashByParent: Map<string, Commit[]>;
  providers: ProviderSet;
  activeProviderView?: ProviderView;
  getCommitData?: (sha: string) => unknown;
  providerLoading?: boolean;
  tabLabel?: (tab: string, sha: string) => string | null | undefined;
}

export function getDefaultDetailTab(
  commit: Commit,
  activeProviderView: ProviderView,
  providers: ProviderSet,
): DetailTab {
  if (isUncommittedHash(commit.hash))
    return providers.hasWorkingTree(activeProviderView) ? activeProviderView : "unstaged";
  if (providers.isProvider(activeProviderView)) return activeProviderView;
  return "files";
}

export function getUncommittedProviderNotice(activeProviderView: ProviderView, providers: ProviderSet): string | null {
  if (!providers.isProvider(activeProviderView) || providers.hasWorkingTree(activeProviderView)) return null;
  return `No ${providers.displayName(activeProviderView)} data for uncommitted changes.`;
}

export function getAvailableTabs(input: TabAvailabilityInput): DetailTab[] {
  const { commit, uncommittedDetail, commitDetail, stashByParent, activeProviderView, providers } = input;

  if (commit && isUncommittedHash(commit.hash)) {
    const ud = uncommittedDetail;
    // A provider that has something for the working tree (Snyk's scan of it): its tabs instead of the files, as on a
    // commit in a provider's view.
    if (activeProviderView && providers.hasWorkingTree(activeProviderView))
      return providers
        .tabsOf(activeProviderView)
        .filter((tab, index) => index === 0 || input.tabLabel?.(tab.id, commit.hash) !== null)
        .map(tab => tab.id);
    return [
      ...(ud?.unstaged.length ? ["unstaged" as const] : []),
      ...(ud?.staged.length ? ["staged" as const] : []),
      ...(ud?.untracked.length ? ["untracked" as const] : []),
    ];
  }

  const tabs: DetailTab[] = [];

  if (activeProviderView && providers.isProvider(activeProviderView)) {
    // Its own tab, and the ones it adds (Snyk's Dependencies) that this commit has.
    providers.tabsOf(activeProviderView).forEach((tab, index) => {
      if (index === 0 || input.tabLabel?.(tab.id, commit?.hash ?? "") !== null) tabs.push(tab.id);
    });
  } else if (commitDetail?.files.length) {
    tabs.push("files");
  }

  if (!providers.isProvider(activeProviderView ?? "git") && stashByParent.has(commit?.hash ?? "")) {
    tabs.push("stashes");
  }

  tabs.push("info");

  return tabs;
}

export function detailTabName(providers: ProviderSet, tab: string): string {
  if (tab === INFO_TAB) return "Info";
  if (tab === STASHES_TAB) return "Stashes";
  const provider = providers.providerOfTab(tab);
  return (provider && providers.tabsOf(provider.id).find(each => each.id === tab)?.label) || tab;
}

export function opensHint(providers: ProviderSet, opens: Readonly<{ tab: string; entry?: string }>): string {
  const name = uiName(detailTabName(providers, opens.tab));
  return opens.entry ? `click to open it in the ${name} tab` : `click to open the ${name} tab`;
}
