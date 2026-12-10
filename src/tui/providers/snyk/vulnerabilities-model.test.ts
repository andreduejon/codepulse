import { expect, test } from "bun:test";
import { groupSnykFixes, groupSnykVulnerabilities } from "../../../core/snyk/parser";
import { finding } from "./test-findings";
import {
  changeSection,
  dependencySections,
  itemKey,
  type Section,
  severityCounts,
  severitySections,
  vulnerabilityItems,
} from "./vulnerabilities-model";

const lodash = finding("SNYK-JS-LODASH-1", "lodash", "4.17.20");
const axios = finding("SNYK-JS-AXIOS-1", "axios", "0.21.0", { severity: "critical" });
const minimist = finding("SNYK-JS-MINIMIST-1", "minimist", "1.2.5", { severity: "low" });
const all = groupSnykVulnerabilities([lodash, axios, minimist]);

test("by severity: every severity in order, the filter's findings under each, the scan's count as the original", () => {
  const shown = groupSnykVulnerabilities([lodash]);
  const sections = severitySections(shown, severityCounts(all));
  expect(sections.map(section => [section.label, section.entries.length, section.original])).toEqual([
    ["CRITICAL", 0, 1],
    ["HIGH", 1, 1],
    ["MEDIUM", 0, 0],
    ["LOW", 0, 1],
  ]);
});

test("by dependency: the unfiltered groups keep their place while the filter empties them", () => {
  const groups = groupSnykFixes(all);
  const sections = dependencySections(groupSnykVulnerabilities([axios]), groups);
  expect(sections.map(section => section.key)).toEqual(groups.map(group => `fix:${group.key}`));
  const axiosSection = sections.find(section => section.entries.length > 0);
  expect(axiosSection?.packages?.[0]).toMatchObject({ name: expect.stringContaining("axios"), self: true });
  expect(sections.filter(section => section.entries.length === 0)).toHaveLength(groups.length - 1);
});

test("NEW and FIXED: their own keys, the filter's findings, the whole count as the original", () => {
  const section = changeSection("new", [lodash, axios], [axios], "against parent 4c5d6e7");
  expect(section).toMatchObject({
    key: "new",
    label: "NEW",
    change: "new",
    original: 2,
    note: "against parent 4c5d6e7",
  });
  expect(section.entries.map(entry => entry.key)).toEqual(groupSnykVulnerabilities([axios]).map(e => `new:${e.key}`));
});

test("the rows: Scan and the controls, sections with findings, an open one's findings, an open finding's fields", () => {
  const sections = severitySections(all, severityCounts(all));
  const high = sections[1] as Section;
  const lodashEntry = high.entries[0];
  const items = vulnerabilityItems({
    scan: true,
    controls: true,
    sections,
    open: { section: section => section.key === high.key, pkg: () => true, finding: key => key === lodashEntry.key },
  });
  const kinds = items.map(item => item.kind);
  expect(kinds.slice(0, 4)).toEqual(["scan", "copyJson", "groupBy", "filter"]);
  // MEDIUM has no findings: no row. CRITICAL and LOW are closed: their heading only.
  expect(items.filter(item => item.kind === "section").map(item => itemKey(item))).toEqual(
    sections.filter(section => section.entries.length > 0).map(section => itemKey({ kind: "section", section })),
  );
  expect(kinds.filter(kind => kind === "finding")).toHaveLength(1);
  expect(kinds.filter(kind => kind === "field").length).toBeGreaterThan(0);

  const bare = vulnerabilityItems({
    scan: false,
    controls: false,
    sections,
    open: { section: () => false, pkg: () => false, finding: () => false },
  });
  expect(bare.every(item => item.kind === "section")).toBe(true);
});

test("dependency rows: an open group's packages, an open package's findings, an empty package none", () => {
  const sections = dependencySections(groupSnykVulnerabilities([axios]), groupSnykFixes(all));
  const items = vulnerabilityItems({
    scan: false,
    controls: false,
    sections,
    open: { section: () => true, pkg: () => true, finding: () => false },
  });
  expect(items.map(item => item.kind)).toEqual(["section", "package", "finding"]);
  const closed = vulnerabilityItems({
    scan: false,
    controls: false,
    sections,
    open: { section: () => true, pkg: () => false, finding: () => false },
  });
  expect(closed.map(item => item.kind)).toEqual(["section", "package"]);
});
