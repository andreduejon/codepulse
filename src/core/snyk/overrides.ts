import type { RegistryLookup } from "./registry-lookup";
import type { SnykDependencyGraph, SnykDependencyPackage } from "./types";

export interface OverrideRule {
  name: string;
  spec: string;
  parent?: string;
}

const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, "$2");

const stepName = (step: string) => {
  const trimmed = step.trim();
  const at = trimmed.indexOf("@", trimmed.startsWith("@") ? 1 : 0);
  return at > 0 ? trimmed.slice(0, at) : trimmed;
};

const PARENT_DELIMITER = /[^ |@]>/;

function splitSelector(selector: string): { parent?: string; target: string } {
  const index = selector.search(PARENT_DELIMITER);
  return index === -1
    ? { target: selector }
    : { parent: selector.slice(0, index + 1), target: selector.slice(index + 2) };
}

export function overrideTarget(selector: string): string {
  return stepName(splitSelector(selector).target);
}

function overrideParent(selector: string): string | undefined {
  const { parent } = splitSelector(selector);
  return parent === undefined ? undefined : stepName(parent);
}

export function parsePnpmLockfileOverrides(lockfile: string): OverrideRule[] {
  const rules: OverrideRule[] = [];
  let inside = false;
  for (const line of lockfile.split(/\r?\n/)) {
    if (!line.startsWith(" ")) {
      inside = line.trimEnd() === "overrides:";
      continue;
    }
    if (!inside) continue;
    const entry = /^ {2}(\S.*?):\s+(.+)$/.exec(line.trimEnd());
    if (!entry) continue;
    const selector = unquote(entry[1]);
    const name = overrideTarget(selector);
    const parent = overrideParent(selector);
    const spec = unquote(entry[2]);
    if (name && spec && spec !== "-") rules.push({ name, spec, ...(parent ? { parent } : {}) });
  }
  return rules;
}

/** Specs pnpm/npm resolve as semver ranges; aliases (`npm:`), references (`$foo`) and protocols match by name. */
const isRange = (spec: string) => /^[\s^~<>=\d*xX]/.test(spec);

/** Semantic versions as pnpm and npm read them; the adapter gives the runtime's (adapters/snyk/semver.ts). */
export interface Semver {
  satisfies: (version: string, range: string) => boolean;
  order: (a: string, b: string) => number;
}

const satisfies = (version: string, spec: string, semver: Semver) => {
  try {
    return semver.satisfies(version, spec);
  } catch {
    return false;
  }
};

// shortcut: a selector's own range (`lodash@<4.17.21`) is dropped, so a package already at the forced version is marked too; match requested ranges if users report false markers.
const forces = (rule: OverrideRule, pkg: SnykDependencyPackage, semver: Semver) =>
  rule.name === pkg.name &&
  (!isRange(rule.spec) || (pkg.version !== null && satisfies(pkg.version, rule.spec, semver)));

export function applyOverrideRules(graph: SnykDependencyGraph, rules: readonly OverrideRule[], semver: Semver): void {
  if (rules.length === 0) return;
  const root = graph.nodes.find(node => node.nodeId === graph.rootNodeId)?.pkgId;
  for (const pkg of graph.packages) {
    if (pkg.id !== root && rules.some(rule => forces(rule, pkg, semver))) pkg.pin = "override";
  }
}

export function highestSatisfying(versions: readonly string[], range: string, semver: Semver): string | null {
  const prerelease = range.includes("-");
  let best: string | null = null;
  for (const version of versions) {
    if (!prerelease && version.includes("-")) continue;
    if (!satisfies(version, range, semver)) continue;
    if (best === null || semver.order(version, best) > 0) best = version;
  }
  return best;
}

interface OverrideParent {
  name: string;
  version: string | null;
  manifest: string | null;
}

function overrideParents(graphs: readonly SnykDependencyGraph[], rule: OverrideRule, semver: Semver): OverrideParent[] {
  const parents = new Map<string, OverrideParent>();
  for (const graph of graphs) {
    const packages = new Map(graph.packages.map(pkg => [pkg.id, pkg]));
    const nodes = new Map(graph.nodes.map(node => [node.nodeId, node]));
    for (const node of graph.nodes) {
      const parent = packages.get(node.pkgId);
      if (!parent || (rule.parent && parent.name !== rule.parent)) continue;
      const asks = node.deps.some(id => {
        const child = packages.get(nodes.get(id)?.pkgId ?? "");
        return !!child && child.pin === "override" && forces(rule, child, semver);
      });
      if (!asks) continue;
      const root = node.nodeId === graph.rootNodeId;
      parents.set(root ? `root:${graph.targetFile}` : parent.id, {
        name: parent.name,
        version: parent.version,
        manifest: root ? graph.targetFile : null,
      });
    }
  }
  return [...parents.values()];
}

async function isRemovable(
  graphs: readonly SnykDependencyGraph[],
  rule: OverrideRule,
  lookup: RegistryLookup,
  rootRanges: (manifest: string) => Promise<Readonly<Record<string, string>>>,
  semver: Semver,
): Promise<boolean> {
  if (!isRange(rule.spec)) return false;
  const parents = overrideParents(graphs, rule, semver);
  if (parents.length === 0) return false;
  const versions = await lookup.versions(rule.name);
  if (!versions) return false;
  const asked = await Promise.all(
    parents.map(async (parent): Promise<{ range?: string; peer?: string } | null> => {
      if (parent.manifest !== null) return { range: (await rootRanges(parent.manifest))[rule.name] };
      if (parent.version === null) return null;
      const manifest = await lookup.dependencies(parent.name, parent.version);
      return manifest && { range: manifest.ranges[rule.name], peer: manifest.peers[rule.name] };
    }),
  );
  const peerOnly = (entry: { range?: string; peer?: string } | null) =>
    entry !== null && entry.range === undefined && entry.peer !== undefined;
  const deciding = asked.filter(entry => !peerOnly(entry));
  const askedRanges = deciding.length > 0 ? deciding.map(entry => entry?.range) : asked.map(entry => entry?.peer);
  return askedRanges.every(range => {
    if (!range || !isRange(range)) return false;
    const resolved = highestSatisfying(versions, range, semver);
    return resolved !== null && satisfies(resolved, rule.spec, semver);
  });
}

export async function markRemovableOverrides(
  graphs: readonly SnykDependencyGraph[],
  rules: readonly OverrideRule[],
  lookup: RegistryLookup,
  rootRanges: (manifest: string) => Promise<Readonly<Record<string, string>>>,
  semver: Semver,
): Promise<void> {
  const pinned = graphs.flatMap(graph => graph.packages.filter(pkg => pkg.pin === "override"));
  const relevant = rules.filter(rule => pinned.some(pkg => forces(rule, pkg, semver)));
  if (relevant.length === 0) return;
  const removable = new Map(
    await Promise.all(
      relevant.map(async rule => [rule, await isRemovable(graphs, rule, lookup, rootRanges, semver)] as const),
    ),
  );
  for (const pkg of pinned) {
    const matching = relevant.filter(rule => forces(rule, pkg, semver));
    if (matching.length > 0 && matching.every(rule => removable.get(rule))) pkg.removable = true;
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function parseNpmOverrides(overrides: unknown, ranges: Readonly<Record<string, string>> = {}): OverrideRule[] {
  const rules: OverrideRule[] = [];
  const add = (name: string, spec: string, parent: string | undefined) => {
    const resolved = spec.startsWith("$") ? ranges[spec.slice(1)] : spec;
    if (name && resolved) rules.push({ name, spec: resolved, ...(parent ? { parent } : {}) });
  };
  const visit = (entries: Record<string, unknown>, parent: string | undefined) => {
    for (const [selector, value] of Object.entries(entries)) {
      if (selector === ".") continue;
      const name = stepName(selector);
      if (typeof value === "string") add(name, value, parent);
      else if (isRecord(value)) {
        if (typeof value["."] === "string") add(name, value["."], parent);
        visit(value, name);
      }
    }
  };
  if (isRecord(overrides)) visit(overrides, undefined);
  return rules;
}

export function parseYarnResolutions(resolutions: unknown): OverrideRule[] {
  if (!isRecord(resolutions)) return [];
  const rules: OverrideRule[] = [];
  for (const [selector, spec] of Object.entries(resolutions)) {
    if (typeof spec !== "string" || !spec) continue;
    const parts = selector.split("/");
    const steps: string[] = [];
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index] ?? "";
      steps.push(part.startsWith("@") && index + 1 < parts.length ? `${part}/${parts[++index]}` : part);
    }
    const name = stepName(steps.at(-1) ?? "");
    const before = steps.at(-2);
    // `bar/**/foo` reaches `foo` at any depth below `bar`, so it names no direct parent.
    const parent = before && before !== "**" ? stepName(before) : undefined;
    if (name) rules.push({ name, spec, ...(parent ? { parent } : {}) });
  }
  return rules;
}

export function rangesOf(manifest: Record<string, unknown>): Record<string, string> {
  const ranges: Record<string, string> = {};
  for (const field of ["optionalDependencies", "devDependencies", "dependencies"]) {
    const value = manifest[field];
    if (!isRecord(value)) continue;
    for (const [name, range] of Object.entries(value)) if (typeof range === "string") ranges[name] = range;
  }
  return ranges;
}
