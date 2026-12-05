/** A Snyk finding for tests, high and fixable by nothing unless `extra` says otherwise. Shared by the Snyk tab tests. */
import type { SnykFinding } from "../../../core/snyk/types";

export const finding = (id: string, dependency: string, installedVersion: string, extra: Partial<SnykFinding> = {}) =>
  ({
    id,
    title: `${id} title`,
    severity: "high",
    dependency,
    installedVersion,
    fixedVersion: null,
    fixedIn: [],
    exploit: null,
    cvssScore: 7.5,
    project: null,
    targetFile: "package.json",
    ...extra,
  }) as SnykFinding;
