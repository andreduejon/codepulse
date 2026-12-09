import { describe, expect, test } from "bun:test";
import {
  compareVersions,
  groupSnykFixes,
  groupSnykVulnerabilities,
  isMatureExploit,
  isSnykScanResult,
  parseSnykOutput,
  snykFixKind,
  snykUpgrade,
} from "./parser";
import { shouldReplaceSnykResult } from "./results";
import type { SnykFinding } from "./types";

const SHA = "a".repeat(40);
const BASE_FINDING: SnykFinding = {
  id: "SNYK-1",
  title: "Bypass",
  severity: "high",
  dependency: "core",
  installedVersion: "11.0.24",
  fixedVersion: "11.0.25",
  project: "app",
  fixedIn: [],
  exploit: null,
  cvssScore: null,
  targetFile: "pom.xml",
  cves: ["CVE-2026-1"],
};

describe("parseSnykOutput & isSnykScanResult", () => {
  test("normalizes single/multi-project outputs, extracts CVEs, excludes licenses, and handles partial project errors", () => {
    const result = parseSnykOutput(
      {
        projectName: "service",
        targetFile: "package.json",
        vulnerabilities: [
          {
            id: "C",
            title: "Critical",
            severity: "critical",
            packageName: "alpha",
            version: "1.0.0",
            from: ["service@1.0.0", "alpha@1.0.0"],
            fixedIn: ["1.1.0"],
            identifiers: { CVE: ["CVE-2026-1234", "CVE-2026-1234"], CWE: ["CWE-287"] },
          },
          {
            id: "H",
            title: "High",
            severity: "high",
            name: "beta",
            version: "2.0.0",
            from: ["service@1.0.0", "parent@3.0.0", "beta@2.0.0"],
            upgradePath: [false, "parent@3.1.0", "beta@2.1.0"],
          },
          { id: "M", severity: "medium", from: ["root@1.0.0", "gamma@3.0.0"] },
          { id: "L", severity: "low", packageName: "delta", version: "4.0.0" },
        ],
      },
      { sha: SHA, scannedAt: "2026-08-21T10:00:00.000Z" },
    );
    expect(result).toMatchObject({
      includesDev: true,
      dependencyProjects: [],
      counts: { critical: 1, high: 1, medium: 1, low: 1 },
    });
    expect(isSnykScanResult(result)).toBe(true);
    expect(result.findings[0]).toMatchObject({
      dependency: "alpha",
      installedVersion: "1.0.0",
      fixedVersion: "1.1.0",
      dependencyType: "direct",
      dependencyPath: ["alpha@1.0.0"],
      cves: ["CVE-2026-1234"],
      project: "service",
      targetFile: "package.json",
    });
    expect(result.findings[1]).toMatchObject({
      fixedVersion: "2.1.0",
      dependencyType: "transitive",
      dependencyPath: ["parent@3.0.0", "beta@2.0.0"],
      upgradeDependency: "parent",
      upgradeVersion: "3.1.0",
    });
    expect(result.findings[2]).toMatchObject({
      dependency: "gamma",
      installedVersion: "3.0.0",
      dependencyType: "direct",
    });

    const multi = parseSnykOutput(
      [
        { projectName: "one", vulnerabilities: [{ id: "A", severity: "high", name: "a", version: "1" }] },
        { projectName: "two", vulnerabilities: [{ id: "B", severity: "low", name: "b", version: "2" }] },
      ],
      { sha: SHA },
    );
    expect(multi.findings.map(f => f.project)).toEqual(["one", "two"]);
    expect(multi.counts).toEqual({ critical: 0, high: 1, medium: 0, low: 1 });

    expect(() => parseSnykOutput({}, { sha: SHA })).toThrow("Snyk output contains no project results.");
    expect(() => parseSnykOutput({ error: "project failed" }, { sha: SHA })).toThrow(
      "Snyk output contains no project results.",
    );

    // Project errors count as failed even when vulnerabilities are also present
    for (const broken of [
      {
        error: "maven failed",
        projectName: "broken",
        vulnerabilities: [{ id: "A", severity: "high", name: "a", version: "1" }],
      },
      { error: "broken project" },
    ]) {
      const partial = parseSnykOutput(
        [broken, { projectName: "working", vulnerabilities: [{ id: "B", severity: "low", name: "b", version: "2" }] }],
        { sha: SHA },
      );
      expect(partial.findings.map(f => f.project)).toEqual(["working"]);
      expect(partial).toMatchObject({
        counts: { critical: 0, high: 0, medium: 0, low: 1 },
        partial: true,
        failedProjects: 1,
      });
    }

    const cves = parseSnykOutput(
      {
        vulnerabilities: [
          { id: "SNYK-CVE-2025-12345", title: "Related to CVE-2024-9999", severity: "high", name: "a", version: "1" },
        ],
      },
      { sha: SHA },
    );
    expect(cves.findings[0].cves).toEqual(["CVE-2025-12345", "CVE-2024-9999"]);

    const noLic = parseSnykOutput(
      {
        vulnerabilities: [
          { id: "snyk:lic:maven:fixture:EPL-2.0", type: "license", severity: "medium", name: "fixture", version: "1" },
          { id: "SNYK-1", severity: "high", name: "fixture", version: "1", fixedIn: ["2"] },
        ],
      },
      { sha: SHA, scannedAt: "2026-10-20T00:00:00.000Z" },
    );
    expect(noLic.findings.map(f => [f.id, f.fixedIn])).toEqual([["SNYK-1", ["2"]]]);
    const { fixedIn: _omitted, ...legacy } = noLic.findings[0];
    expect(isSnykScanResult({ ...noLic, findings: [legacy] })).toBe(false);
  });

  test.each([
    {
      displayTargetFile: "./packages/app/package.json",
      targetFile: "legacy.json",
      expected: "packages/app/package.json",
    },
    {
      displayTargetFile: ".\\packages\\app\\package.json",
      targetFile: "legacy.json",
      expected: "packages/app/package.json",
    },
    { displayTargetFile: "packages/app/package.json", expected: "packages/app/package.json" },
    { displayTargetFile: "/private/fixture/package.json", targetFile: "package.json", expected: "package.json" },
    { targetFile: "./legacy/package.json", expected: "legacy/package.json" },
    { targetFile: "packages/fixture app/package.json", expected: "packages/fixture app/package.json" },
  ])("prefers displayTargetFile with legacy fallback (%#)", ({ expected, ...targets }) => {
    const result = parseSnykOutput(
      { ...targets, vulnerabilities: [{ id: "A", severity: "high", name: "fixture", version: "1" }] },
      { sha: SHA },
    );
    expect(result.findings[0].targetFile).toBe(expected);
    expect(isSnykScanResult(result)).toBe(true);
  });

  test.each([
    "../package.json",
    "packages/../package.json",
    "/private/fixture/package.json",
    "C:\\fixture\\package.json",
    "C:package.json",
    "\\\\host\\share\\package.json",
    "package\0.json",
  ])("drops unsafe target field %j", target => {
    for (const field of ["displayTargetFile", "targetFile"]) {
      const result = parseSnykOutput(
        { [field]: target, vulnerabilities: [{ id: "A", severity: "high", name: "fixture", version: "1" }] },
        { sha: SHA },
      );
      expect([result.findings[0].targetFile, result.findings[0].project]).toEqual([null, null]);
      expect(isSnykScanResult(result)).toBe(true);
    }
  });

  test.each(["/private/fixture/repo", "C:\\fixture\\repo", "\\\\host\\share\\repo"])(
    "drops absolute project name %j and raw result.path",
    projectName => {
      const result = parseSnykOutput(
        {
          projectName,
          displayTargetFile: "packages/app/package.json",
          targetFile: "/private/fixture/target/package.json",
          path: "/private/fixture/raw-result-path",
          vulnerabilities: [{ id: "A", severity: "high", name: "fixture", version: "1" }],
        },
        { sha: SHA },
      );
      expect(result.findings[0]).toMatchObject({ project: null, targetFile: "packages/app/package.json" });
      expect(JSON.stringify(result)).not.toContain("/private/fixture");
      expect(JSON.stringify(result)).not.toContain(JSON.stringify(projectName).slice(1, -1));
      expect(isSnykScanResult(result)).toBe(true);
    },
  );

  test("deduplicates counts per (vuln, manifest, pkg), validates partial/failedTargets, and guards replacement", () => {
    const dedup = parseSnykOutput(
      {
        vulnerabilities: [
          { id: "SNYK-JS-FOO-1", severity: "critical", name: "foo", version: "1.0.0", from: ["app@1", "foo@1.0.0"] },
          {
            id: "SNYK-JS-FOO-1",
            severity: "critical",
            name: "foo",
            version: "1.0.0",
            from: ["app@1", "a@1", "foo@1.0.0"],
          },
          {
            id: "SNYK-JS-FOO-1",
            severity: "critical",
            name: "foo",
            version: "1.0.0",
            from: ["app@1", "b@1", "foo@1.0.0"],
          },
          { id: "SNYK-JS-BAR-2", severity: "critical", name: "bar", version: "2.0.0" },
        ],
      },
      { sha: SHA },
    );
    expect(dedup.findings).toHaveLength(4);
    expect(dedup.counts).toEqual({ critical: 2, high: 0, medium: 0, low: 0 });
    expect(groupSnykVulnerabilities(dedup.findings).map(e => [e.finding.id, e.paths])).toEqual([
      ["SNYK-JS-BAR-2", 1],
      ["SNYK-JS-FOO-1", 3],
    ]);
    expect(isSnykScanResult({ ...dedup, counts: { critical: 4, high: 0, medium: 0, low: 0 } })).toBe(false);
    expect(
      parseSnykOutput(
        [
          {
            displayTargetFile: "api/pom.xml",
            vulnerabilities: [{ id: "S-1", severity: "high", name: "a", version: "1" }],
          },
          {
            displayTargetFile: "web/pom.xml",
            vulnerabilities: [{ id: "S-1", severity: "high", name: "a", version: "1" }],
          },
        ],
        { sha: SHA },
      ).counts.high,
    ).toBe(2);

    const complete = parseSnykOutput({ vulnerabilities: [] }, { sha: SHA, scannedAt: "2026-08-21T10:00:00.000Z" });
    const partial = parseSnykOutput([{ error: "broken" }, { projectName: "working", vulnerabilities: [] }], {
      sha: SHA,
      scannedAt: "2026-08-24T10:00:00.000Z",
    });
    expect([
      shouldReplaceSnykResult(undefined, partial),
      shouldReplaceSnykResult(partial, complete),
      shouldReplaceSnykResult(complete, partial),
      shouldReplaceSnykResult(complete, partial, true),
      shouldReplaceSnykResult(partial, { ...complete, scannedAt: "2026-08-25T10:00:00.000Z" }),
      shouldReplaceSnykResult(complete, { ...complete, scannedAt: "2026-08-25T10:00:00.000Z" }),
    ]).toEqual([true, false, false, true, true, true]);

    const base = {
      sha: SHA,
      scannedAt: "2026-08-21T10:00:00.000Z",
      includesDev: true,
      dependencyProjects: [],
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      findings: [],
    };
    const p = { ...base, partial: true, failedProjects: 1 };
    const named = { ...p, failedTargets: ["vendor/lib/package.json"] };
    for (const [candidate, ok] of [
      [{ ...base, failedProjects: 1 }, false],
      [named, true],
      [{ ...base, failedTargets: ["vendor/lib/package.json"] }, false],
      [{ ...p, failedTargets: [] }, false],
      [{ ...p, failedTargets: ["a/package.json", "b/package.json"] }, false],
      [{ ...p, failedTargets: ["/tmp/package.json"] }, false],
      [{ ...p, failedTargets: ["../package.json"] }, false],
      [{ ...named, failureReasons: { "vendor/lib/package.json": "No lockfile." } }, true],
      [{ ...p, failureReasons: { "vendor/lib/package.json": "No lockfile." } }, false],
      [{ ...named, failureReasons: { "other/package.json": "No lockfile." } }, false],
      [{ ...named, failureReasons: { "vendor/lib/package.json": " " } }, false],
    ] as const)
      expect(isSnykScanResult(candidate)).toBe(ok);
  });

  test.each([
    { includesDev: undefined },
    { includesDev: false },
    { dependencyProjects: undefined },
    { dependencyProjects: null },
    { dependencyProjects: {} },
  ])("rejects malformed snapshot metadata (%#)", fields => {
    expect(isSnykScanResult({ ...parseSnykOutput({ vulnerabilities: [] }, { sha: SHA }), ...fields })).toBe(false);
  });

  test.each([
    { targetFile: "/private/fixture/package.json" },
    { targetFile: "../package.json" },
    { targetFile: "./package.json" },
    { targetFile: "packages\\app\\package.json" },
    { project: "/private/fixture/repo" },
    { project: "C:\\fixture\\repo" },
  ])("rejects cached findings with unsafe paths (%#)", fields => {
    const scan = parseSnykOutput(
      { vulnerabilities: [{ id: "A", severity: "high", name: "fixture", version: "1" }] },
      { sha: SHA },
    );
    expect(isSnykScanResult({ ...scan, findings: [{ ...scan.findings[0], ...fields }] })).toBe(false);
  });
});

describe("versions, fixes, CVSS & grouping", () => {
  test("fixedIn, SemVer vs Maven version ordering, fix kind, and no-op upgrade paths", () => {
    const parseFixed = (fixedIn: string[], version = "11.0.24", packageManager = "npm") =>
      parseSnykOutput(
        {
          vulnerabilities: [
            {
              id: "x",
              severity: "high",
              packageName: "core",
              packageManager,
              version,
              fixedIn,
              from: ["app@1", `core@${version}`],
            },
          ],
        },
        { sha: SHA, scannedAt: "now" },
      ).findings[0].fixedVersion;

    expect(parseFixed(["9.0.122", "10.1.47", "11.0.25", "11.0.30"])).toBe("11.0.25");
    expect(parseFixed(["9.1.4.Final"], "9.1.3.Final")).toBe("9.1.4.Final");
    expect(parseFixed(["1.0.0", "2.0.0"], "3.0.0")).toBe("1.0.0, 2.0.0");
    expect(parseFixed(["1.0.0", "2.0.0"], "1.0.0-beta.1")).toBe("1.0.0");
    expect(parseFixed(["1.2.3", "2.0.0"], "1.2.3-1")).toBe("1.2.3");
    expect(parseFixed(["1.2.4", "2.0.0"], "1.2.3-1", "maven")).toBe("1.2.4");

    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0-beta.1")).toBeGreaterThan(0);
    expect(compareVersions("2.5.0-RC1", "2.5.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-beta.2", "1.0.0-beta.1")).toBeGreaterThan(0);
    expect(compareVersions("1.2.3-1", "1.2.3", true)).toBeLessThan(0);
    expect(compareVersions("1.2.3-1", "1.2.3")).toBeGreaterThan(0);
    expect(compareVersions("9.1.4.Final", "9.1.4")).toBeGreaterThan(0);

    // Project-level packageManager propagates to vulnerabilities
    const mavenProj = parseSnykOutput(
      {
        packageManager: "maven",
        vulnerabilities: [
          {
            id: "x",
            severity: "high",
            packageName: "core",
            version: "1.2.3-1",
            fixedIn: ["1.2.3", "1.2.4"],
            from: ["app@1", "core@1.2.3-1"],
          },
        ],
      },
      { sha: SHA, scannedAt: "now" },
    );
    expect(mavenProj.findings[0]).toMatchObject({ fixedVersion: "1.2.4", notSemver: true });

    expect(
      snykFixKind({ ...BASE_FINDING, dependencyType: "transitive", upgradeDependency: "parent", upgradeVersion: "2" }),
    ).toBe("upgrade");
    expect(snykFixKind({ ...BASE_FINDING, dependencyType: "direct" })).toBe("upgrade");
    expect(snykFixKind({ ...BASE_FINDING, dependencyType: "transitive" })).toBe("override");
    expect(snykFixKind({ ...BASE_FINDING, fixedVersion: null })).toBe("no fix");

    const parseNoop = (fixedIn: string[]) =>
      parseSnykOutput(
        {
          vulnerabilities: [
            {
              id: "SNYK-JS-BRACES-1",
              severity: "high",
              packageName: "braces",
              version: "3.0.3",
              fixedIn,
              isUpgradable: true,
              from: ["app@1.0.0", "build-angular@21.2.28", "build-webpack@0.2102.28", "chokidar@3.6.0", "braces@3.0.3"],
              upgradePath: [false, "build-angular@21.2.28", "build-webpack@0.2102.28"],
            },
          ],
        },
        { sha: SHA, scannedAt: "now" },
      ).findings[0];
    expect(parseNoop([])).toMatchObject({ upgradeDependency: null, upgradeVersion: null });
    expect(snykFixKind(parseNoop([]))).toBe("no fix");
    expect(snykFixKind(parseNoop(["3.0.4"]))).toBe("override");
    const stored = { ...parseNoop([]), upgradeDependency: "build-angular", upgradeVersion: "21.2.28" };
    expect(snykUpgrade(stored)).toBeNull();
    expect(snykFixKind(stored)).toBe("no fix");
    expect(snykUpgrade({ ...stored, upgradeVersion: "21.3.0" })).toEqual({
      name: "build-angular",
      from: "21.2.28",
      version: "21.3.0",
    });
  });

  test("groups vulnerabilities, sorts by fix kind and CVSS, computes exploit maturity, and groups direct-dependency fixes", () => {
    const entries = groupSnykVulnerabilities([
      { ...BASE_FINDING, fixedVersion: null },
      { ...BASE_FINDING, targetFile: "api/pom.xml", dependencyType: "transitive" },
      { ...BASE_FINDING, targetFile: "api/pom.xml", dependencyType: "transitive" },
      { ...BASE_FINDING, targetFile: "api/pom.xml", dependency: "websocket", dependencyType: "direct" },
      { ...BASE_FINDING, id: "SNYK-2", cves: [] },
    ]);
    expect(entries.map(e => [e.label, e.finding.targetFile, e.finding.dependency, e.fix, e.paths])).toEqual([
      ["CVE-2026-1", "api/pom.xml", "websocket", "upgrade", 1],
      ["CVE-2026-1", "api/pom.xml", "core", "override", 2],
      ["SNYK-2", "pom.xml", "core", "override", 1],
      ["CVE-2026-1", "pom.xml", "core", "no fix", 1],
    ]);

    const [cvss] = parseSnykOutput(
      { vulnerabilities: [{ id: "A", severity: "high", name: "a", version: "1", cvssScore: 8.1, exploit: "Mature" }] },
      { sha: SHA, scannedAt: "2026-10-20T00:00:00.000Z" },
    ).findings;
    expect([cvss.cvssScore, cvss.exploit, isMatureExploit(cvss)]).toEqual([8.1, "Mature", true]);
    expect(isMatureExploit({ ...cvss, exploit: "Proof of Concept" })).toBe(false);
    expect(
      groupSnykVulnerabilities([
        { ...cvss, id: "LOW", cvssScore: 5 },
        { ...cvss, id: "NONE", cvssScore: null },
        { ...cvss, id: "HIGH", cvssScore: 9.8 },
      ]).map(e => e.label),
    ).toEqual(["HIGH", "LOW", "NONE"]);

    const base: SnykFinding = { ...BASE_FINDING, cves: [], installedVersion: "1.0.0", dependencyType: "transitive" };
    const findings: SnykFinding[] = [
      {
        ...base,
        id: "A",
        dependency: "core",
        fixedVersion: "1.0.5",
        dependencyPath: ["starter@4.1.1", "core@1.0.0"],
        cvssScore: 9.3,
      },
      {
        ...base,
        id: "B",
        dependency: "core",
        fixedVersion: "1.0.9",
        dependencyPath: ["starter@4.1.1", "core@1.0.0"],
        cvssScore: 5,
      },
      { ...base, id: "C", dependency: "ws", fixedVersion: "1.0.7", dependencyPath: ["starter@4.1.1", "ws@1.0.0"] },
      { ...base, id: "D", dependency: "json", fixedVersion: null, dependencyPath: ["encoder@9", "json@1.0.0"] },
      {
        ...base,
        id: "E",
        dependency: "lib",
        fixedVersion: "2.0.0",
        dependencyPath: ["ui@3", "lib@1.0.0"],
        upgradeDependency: "ui",
        upgradeVersion: "3.1",
      },
    ];
    const grouped = groupSnykVulnerabilities(findings);
    const groups = groupSnykFixes(grouped);
    expect(groups.map(g => [g.key, g.entries.length])).toEqual([
      ["ui@3", 1],
      ["starter@4.1.1", 3],
      ["encoder@9", 1],
    ]);
    expect(groups.reduce((s, g) => s + g.entries.length, 0)).toBe(grouped.length);
    expect([groups[0].self?.from, groups[0].self?.version, groups[0].packages]).toEqual(["3", "3.1", []]);
    expect(groups[1].self).toBeNull();
    const pkgs = (i: number) => groups[i].packages.map(p => [p.name, p.from, p.version, p.entries.map(e => e.label)]);
    expect(pkgs(1)).toEqual([
      ["core", "1.0.0", "1.0.9", ["A", "B"]],
      ["ws", "1.0.0", "1.0.7", ["C"]],
    ]);
    expect(pkgs(2)).toEqual([["json", "1.0.0", null, ["D"]]]);

    const needing = (fixedVersion: string, id: string, notSemver?: boolean): SnykFinding => ({
      ...base,
      id,
      targetFile: "package.json",
      dependency: "core",
      fixedVersion,
      dependencyPath: ["starter@4.1.1", "core@1.0.0"],
      ...(notSemver ? { notSemver } : {}),
    });
    const highest = (fs: SnykFinding[]) => groupSnykFixes(groupSnykVulnerabilities(fs))[0]?.packages[0]?.version;
    expect(highest([needing("1.2.3", "A"), needing("1.2.3-2", "B")])).toBe("1.2.3");
    expect(highest([needing("1.2.3", "A", true), needing("1.2.3-2", "B", true)])).toBe("1.2.3-2");
  });
});
