import type { SnykScanResult } from "../../../core/snyk/types";
import type { DetailTabNavProps } from "../shared/detail-tree";
import { TabControlRow, type TabRows, useTabRows } from "../shared/tab-controls";
import type { SnykBaseline } from "./scan-diff";
import type { SnykViewMemory } from "./view-memory";

export interface SnykDetailTabProps extends Omit<DetailTabNavProps, "memory"> {
  scan: SnykScanResult | null;
  onScan: () => void | Promise<void>;
  contentWidth?: number;
  loading?: boolean;
  unavailable?: boolean;
  workingTree?: boolean;
  baseline?: SnykBaseline | null;
  takePendingFilter?: () => string | null;
  memory?: SnykViewMemory;
  active?: () => boolean;
}

export const scanLabel = (props: Pick<SnykDetailTabProps, "scan" | "workingTree">) =>
  `${props.scan ? "Rescan" : "Scan"} ${props.workingTree ? "working tree" : "commit"}`;

export const snykScanIdentity = (scan: SnykScanResult | null) => (scan ? `${scan.sha}:${scan.scannedAt}` : "");
export const useSnykRows = (props: Readonly<SnykDetailTabProps>, activate: () => unknown) =>
  useTabRows(props, activate, "scan");
export type SnykRows = TabRows;
export const SnykControlRow = TabControlRow;
