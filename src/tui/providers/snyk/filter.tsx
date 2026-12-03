import { snykFixKind } from "../../../core/snyk/parser";
import type { SnykFinding } from "../../../core/snyk/types";
import { TabFilterRow, useTabFilter } from "../shared/tab-controls";
import type { SnykDetailTabProps } from "./tab-shared";

/** `name@version` queries match the finding's own package exactly (like Dependencies); anything else is a substring of any field. */
export function filterSnykFindings(findings: readonly SnykFinding[], query: string): SnykFinding[] {
  const term = query.trim().toLowerCase();
  if (term.lastIndexOf("@") > 0)
    return findings.filter(finding => `${finding.dependency}@${finding.installedVersion}`.toLowerCase() === term);
  return findings.filter(
    finding =>
      !term ||
      [
        finding.dependency,
        `${finding.dependency}@${finding.installedVersion}`,
        finding.title,
        finding.id,
        ...(finding.cves ?? []),
        snykFixKind(finding),
        finding.exploit ?? "",
        finding.targetFile ?? "",
        finding.dependencyPath?.[0] ?? "",
      ].some(value => value.toLowerCase().includes(term)),
  );
}

export { highlightMatch } from "../shared/tab-controls";

/** Snyk's filter: it edits once there is a scan to filter. */
export const useSnykFilter = (props: Readonly<SnykDetailTabProps>, position: number | (() => number) = 1) =>
  useTabFilter(props, position, () => !!props.scan);

/** Snyk's filter row: its placeholder unless the tab gives another. */
export function SnykFilterRow(
  props: Omit<Parameters<typeof TabFilterRow>[0], "placeholder"> & { placeholder?: string },
) {
  return <TabFilterRow {...props} placeholder={props.placeholder ?? "Enter vulnerability filter…"} />;
}
