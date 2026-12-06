import type { SnykScanResult } from "../../../core/snyk/types";
import type { DetailNavRef } from "../../components/detail-types";
import type { RowShortcut } from "../shared/open-row";
import { TabControlRow, type TabRows, useTabRows } from "../shared/tab-controls";
import type { SnykBaseline } from "./scan-diff";
import type { SnykViewMemory } from "./view-memory";

export interface SnykDetailTabProps {
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  scan: SnykScanResult | null;
  onScan: () => void | Promise<void>;
  contentWidth?: number;
  loading?: boolean;
  /** Snyk cannot scan (disabled token, setup missing): Scan is muted and left out of the cursor order. */
  unavailable?: boolean;
  /** The uncommitted node's: it scans the working tree as it is now, not a commit. */
  workingTree?: boolean;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorAction: (action: string | null) => void;
  setDetailCursorIndex: (idx: number) => void;
  /** The earlier scan NEW and FIXED compare with (see findSnykBaseline); none, no NEW or FIXED. */
  baseline?: SnykBaseline | null;
  /** Footer row shortcut (`o open` on a finding). */
  setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
  /** Vulnerabilities: a filter handed over by the Dependencies jump, read once when the tab opens. */
  takePendingFilter?: () => string | null;
  /** Survives tab switches; each tab restores its state from it for the same scan. */
  memory?: SnykViewMemory;
  /** False once another tab is selected, so its cursor reset is not recorded. */
  active?: () => boolean;
}

/** The scan row's label: `Scan commit`, `Rescan working tree`. */
export const scanLabel = (props: Pick<SnykDetailTabProps, "scan" | "workingTree">) =>
  `${props.scan ? "Rescan" : "Scan"} ${props.workingTree ? "working tree" : "commit"}`;

/** `sha:scannedAt`: a rescan of the same commit is another scan. */
export const snykScanIdentity = (scan: SnykScanResult | null) => (scan ? `${scan.sha}:${scan.scannedAt}` : "");

/** Snyk's rows: the shared ones, with Scan as the action row. */
export const useSnykRows = (props: Readonly<SnykDetailTabProps>, activate: () => unknown) =>
  useTabRows(props, activate, "scan");

export type SnykRows = TabRows;

export const SnykControlRow = TabControlRow;
