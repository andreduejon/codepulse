import {
  groupSnykFixes,
  groupSnykVulnerabilities,
  isMatureExploit,
  type SnykFixGroup,
  type SnykFixKind,
  type SnykFixPackage,
  type SnykVulnerabilityEntry,
  snykUpgrade,
} from "../../../core/snyk/parser";
import type { SnykFinding, SnykSeverity } from "../../../core/snyk/types";
import type { LegendItem } from "../../components/detail-legend";
import type { Theme } from "../../context/theme";

export type Section = {
  key: string;
  /** Header text: `HIGH` or the short `artifact@version`. */
  label: string;
  severity?: SnykSeverity;
  /** Dependency view only: package rows, listed from the unfiltered scan. */
  packages?: PackageRow[];
  entries: SnykVulnerabilityEntry[];
  /** Unfiltered entry count, shown as `/M` while filtering. */
  original: number;
  /** NEW or FIXED: what changed against an earlier scan. Its own tree with a muted heading. */
  change?: "new" | "fixed";
  /** Muted text after the label: the scan NEW and FIXED compare with (`against parent 4c5d6e7`). */
  note?: string;
};
export type PackageRow = {
  key: string;
  name: string;
  /** The group's own dependency; shown as muted `self`. */
  self: boolean;
  entries: SnykVulnerabilityEntry[];
  original: number;
};
export type DetailField = "title" | "package" | "via" | "manifest" | "paths" | "exploit" | "fix";
export type DetailLine = {
  text: string;
  /** Shown instead of `text` while the cursor is on the row (e.g. full Maven coordinates). */
  full?: string;
  /** Right-aligned muted text (e.g. `11.0.24 → 11.0.25`). */
  suffix?: string;
  tone: "plain" | "muted" | "exploit" | SnykFixKind;
  wrap?: boolean;
  field?: DetailField;
  copy?: string;
};
export type FlatItem =
  | { kind: "scan" }
  | { kind: "copyJson" }
  | { kind: "groupBy" }
  | { kind: "filter" }
  | { kind: "section"; section: Section }
  | { kind: "package"; pkg: PackageRow }
  | { kind: "finding"; entry: SnykVulnerabilityEntry }
  | { kind: "field"; owner: string; line: DetailLine };

/** Pinned below the tab when the scan has findings. */
export const VULNERABILITY_LEGEND: LegendItem[] = [
  [[["●", theme => toneColor(theme, "upgrade")]], "upgrade"],
  [[["●", theme => toneColor(theme, "override")]], "override"],
  [[["●", theme => toneColor(theme, "no fix")]], "no fix"],
  [[["!", theme => toneColor(theme, "exploit")]], "mature exploit"],
];
/** Row tail: " " + 4-char score + " " + exploit marker + " " + fix dot (colored like CI status). */
export const ROW_TAIL_WIDTH = 9;

export function toneColor(theme: Theme, tone: DetailLine["tone"]): string {
  if (tone === "upgrade") return theme.success;
  if (tone === "override") return theme.warning;
  if (tone === "plain") return theme.foreground;
  return tone === "exploit" ? theme.error : theme.foregroundMuted;
}

/** `group:artifact@version` → `artifact@version`; npm names have no group and stay as they are. */
/** A Snyk vulnerability's public page; license and custom issues have none. */
export function snykVulnerabilityUrl(id: string): string | null {
  return /^SNYK-[A-Z0-9][A-Z0-9-]*$/i.test(id) ? `https://security.snyk.io/vuln/${id}` : null;
}

export function shortCoordinate(value: string): string {
  return value.slice(value.lastIndexOf(":") + 1);
}

/** Package rows of a group: the dependency itself (`self`) first, then overrides. */
export function packagesOf(group: SnykFixGroup): SnykFixPackage[] {
  return [...(group.self ? [group.self] : []), ...group.packages];
}

function fixText(entry: SnykVulnerabilityEntry): string {
  const finding = entry.finding;
  const upgrade = snykUpgrade(finding);
  if (upgrade) return `Upgrade ${compactDependencyName(upgrade.name)} ${upgrade.from ?? "?"} → ${upgrade.version}`;
  if (entry.fix === "upgrade")
    return `Upgrade ${compactDependencyName(finding.dependency)} ${finding.installedVersion} → ${finding.fixedVersion}`;
  return finding.fixedVersion ? `Fixed in ${finding.fixedVersion}` : "No fixed version available";
}

export function detailLines(entry: SnykVulnerabilityEntry): DetailLine[] {
  const finding = entry.finding;
  const via = finding.dependencyType === "transitive" ? finding.dependencyPath?.[0] : undefined;
  const pkg = `${finding.dependency}@${finding.installedVersion}`;
  const exploit =
    finding.exploit && !/^(not defined|no known exploit)$/i.test(finding.exploit) ? finding.exploit : null;
  const lines: (DetailLine | null)[] = [
    { text: finding.title, tone: "muted", wrap: true, field: "title", copy: finding.title },
    { text: shortCoordinate(pkg), full: pkg, tone: "muted", field: "package", copy: pkg },
    via
      ? { text: `via ${shortCoordinate(via)}`, full: `via ${via}`, tone: "muted", field: "via", copy: via }
      : finding.dependencyType === "direct"
        ? { text: "direct dependency", tone: "muted", field: "via", copy: pkg }
        : null,
    finding.targetFile
      ? { text: finding.targetFile, tone: "muted", field: "manifest", copy: finding.targetFile }
      : null,
    entry.paths > 1
      ? { text: `${entry.paths} paths`, tone: "muted", field: "paths", copy: `${entry.paths} paths` }
      : null,
    exploit
      ? {
          text: `Exploit: ${exploit}`,
          tone: isMatureExploit(finding) ? "exploit" : "muted",
          field: "exploit",
          copy: exploit,
        }
      : null,
    { text: fixText(entry), tone: entry.fix, field: "fix", copy: fixText(entry) },
  ];
  return lines.filter((line): line is DetailLine => line !== null);
}

export function itemKey(item: FlatItem): string {
  if (item.kind === "scan" || item.kind === "copyJson" || item.kind === "groupBy" || item.kind === "filter")
    return item.kind;
  if (item.kind === "section") return `section:${item.section.key}`;
  if (item.kind === "package") return item.pkg.key;
  if (item.kind === "finding") return `finding:${item.entry.key}`;
  return `field:${item.owner}:${item.line.field}:${item.line.copy ?? item.line.text}`;
}

function compactDependencyName(value: string): string {
  const separator = value.lastIndexOf(":");
  return separator >= 0 ? value.slice(separator + 1) : value;
}

export const SEVERITIES: readonly SnykSeverity[] = ["critical", "high", "medium", "low"];
/** Every severity's section starts open. */
export const severitySectionKeys = (): string[] => SEVERITIES.map(severity => `severity:${severity}`);

/** How many unique findings of each severity. */
export function severityCounts(entries: readonly SnykVulnerabilityEntry[]): Record<SnykSeverity, number> {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 } as Record<SnykSeverity, number>;
  for (const entry of entries) counts[entry.finding.severity]++;
  return counts;
}

/** By severity: a section each, the filter's findings under it, the scan's count as its original. */
export const severitySections = (
  entries: readonly SnykVulnerabilityEntry[],
  original: Readonly<Record<SnykSeverity, number>>,
): Section[] =>
  SEVERITIES.map(severity => ({
    key: `severity:${severity}`,
    label: severity.toUpperCase(),
    severity,
    entries: entries.filter(entry => entry.finding.severity === severity),
    original: original[severity],
  }));

/**
 * By dependency: the unfiltered groups fix the list and its order (filtering only changes the counts, as for the
 * severities), each with its packages, the dependency itself first.
 */
export function dependencySections(
  entries: readonly SnykVulnerabilityEntry[],
  originalGroups: readonly SnykFixGroup[],
): Section[] {
  const filtered = new Map(groupSnykFixes(entries).map(group => [group.key, group]));
  return originalGroups.map(original => {
    const group = filtered.get(original.key);
    const key = `fix:${original.key}`;
    const current = new Map((group ? packagesOf(group) : []).map(pkg => [pkg.name, pkg.entries]));
    return {
      key,
      label: shortCoordinate(original.key),
      entries: group?.entries ?? [],
      original: original.entries.length,
      packages: packagesOf(original).map(pkg => ({
        key: `package:${key}:${pkg.name}`,
        name: pkg.name,
        self: pkg === original.self,
        entries: current.get(pkg.name) ?? [],
        original: pkg.entries.length,
      })),
    };
  });
}

/**
 * NEW (the added findings, which stay under their severity too) or FIXED (the earlier scan's gone ones): `shown` are
 * those the filter keeps, `all` give the original count. Its entries have keys of their own, so a finding under its
 * severity and under NEW opens and takes the cursor in each on its own.
 */
export const changeSection = (
  change: "new" | "fixed",
  all: readonly SnykFinding[],
  shown: readonly SnykFinding[],
  note: string,
): Section => ({
  key: change,
  label: change.toUpperCase(),
  change,
  note,
  entries: groupSnykVulnerabilities(shown).map(entry => ({ ...entry, key: `${change}:${entry.key}` })),
  original: groupSnykVulnerabilities(all).length,
});

/**
 * The rows the cursor moves through: Scan (left out while Snyk is unavailable), Copy, Group by and the filter (when
 * there are findings to show), then each section with findings, an open one's packages and findings, an open
 * finding's fields.
 */
export function vulnerabilityItems(input: {
  scan: boolean;
  controls: boolean;
  sections: readonly Section[];
  open: {
    section: (section: Section) => boolean;
    pkg: (pkg: PackageRow) => boolean;
    finding: (key: string) => boolean;
  };
}): FlatItem[] {
  const { open } = input;
  const entryItems = (entry: SnykVulnerabilityEntry): FlatItem[] => [
    { kind: "finding", entry },
    ...(open.finding(entry.key)
      ? detailLines(entry)
          .filter(line => line.field)
          .map((line): FlatItem => ({ kind: "field", owner: entry.key, line }))
      : []),
  ];
  return [
    ...(input.scan ? [{ kind: "scan" as const }] : []),
    ...(input.controls
      ? [{ kind: "copyJson" as const }, { kind: "groupBy" as const }, { kind: "filter" as const }]
      : []),
    ...input.sections.flatMap((section): FlatItem[] =>
      section.entries.length === 0
        ? []
        : [
            { kind: "section", section },
            ...(open.section(section)
              ? section.packages
                ? section.packages.flatMap((pkg): FlatItem[] =>
                    pkg.entries.length === 0
                      ? []
                      : [{ kind: "package", pkg }, ...(open.pkg(pkg) ? pkg.entries.flatMap(entryItems) : [])],
                  )
                : section.entries.flatMap(entryItems)
              : []),
          ],
    ),
  ];
}
