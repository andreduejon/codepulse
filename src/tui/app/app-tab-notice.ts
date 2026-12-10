import { bannerParts } from "../../core/banner";
import { isUncommittedHash } from "../../core/git/types";
import type { ProviderView } from "../../core/provider-model";
import type { ProviderSet } from "../../core/provider-set";
import type { ProviderStatus } from "../context/state";

export interface TabNotice {
  key: string;
  fromStatus: boolean;
  kind: "warning" | "info";
  title: string;
  detail: string[];
  entries: { label: string; text?: string }[];
  footer?: string;
}

export function isTabNoticeStatus(status: ProviderStatus): boolean {
  return status.kind === "warning";
}

export function tabNoticeFor(input: {
  view: ProviderView;
  source: string;
  status: ProviderStatus;
  providerNotice: TabNotice | null;
}): TabNotice | null {
  if (input.view === "git" || input.view === "dashboard") return null;
  if (input.status.kind === "warning") {
    const { title, detail } = bannerParts(input.source, input.status.message);
    return {
      key: `status:${input.view}:${input.status.message}`,
      fromStatus: true,
      kind: "warning",
      title,
      detail,
      entries: [],
    };
  }
  return input.providerNotice;
}

export const hasProviderNotice = (hash: string, view: string, providers: ProviderSet): boolean =>
  !!hash && (!isUncommittedHash(hash) || providers.hasWorkingTree(view));
