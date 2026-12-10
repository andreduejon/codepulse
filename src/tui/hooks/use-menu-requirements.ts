import { type Accessor, createEffect, createMemo, createSignal, on } from "solid-js";
import type { AppPorts } from "../../core/app-ports";
import { type Requirement, shownRequirements } from "../../core/requirements";
import { type TokenSettings, tokenCommandOf, tokenCommandRequirements } from "../../core/token";
import type { AnyProviderModule } from "../providers/module";
import type { RepoSettings } from "../types/repo-settings";
import type { SettingItem } from "./menu-items-types";
import { createToolChecks } from "./tool-checks";

/**
 * Menu → Providers' Requirements: what the providers that are on need on this machine, each tool checked as it is first
 * needed. Read once the tab is first shown: the repository's tracked paths (what its projects need), then each tool
 * through the provider's own check. Git isn't here: codepulse doesn't start without it.
 */
export function useMenuRequirements(opts: {
  /** The Providers tab is shown. */
  shown: Accessor<boolean>;
  providerSettings?: Accessor<RepoSettings | undefined>;
  modules: readonly AnyProviderModule[];
  ports: Pick<AppPorts, "git" | "system" | "providers">;
  repoPath: Accessor<string>;
}): Accessor<SettingItem[]> {
  const { git, system, providers } = opts.ports;
  const [trackedFiles, setTrackedFiles] = createSignal<readonly string[] | null>(null);
  const readTrackedFiles = () => git.trackedFiles(opts.repoPath()).then(files => files ?? []);
  let filesRequested = false;
  createEffect(() => {
    if (filesRequested || !opts.shown()) return;
    filesRequested = true;
    void readTrackedFiles().then(setTrackedFiles);
  });

  /**
   * What the providers that are on need for the paths read, one of each tool. A provider that is off needs none. The
   * checks' results don't change it: they only decide which rows show.
   */
  const needs = createMemo<Requirement[]>(() => {
    const repoSettings = opts.providerSettings?.();
    const files = trackedFiles();
    if (!repoSettings || files === null) return [];
    const all = opts.modules.flatMap(m =>
      m.requirements && repoSettings.of(m.definition)().enabled
        ? m.requirements(files, providers.adapters(m.definition))
        : [],
    );
    // The programs the providers that are on take their tokens from (`gh auth token`): one row each.
    const commands = opts.modules.flatMap(m => {
      const s = repoSettings.of(m.definition)() as Partial<TokenSettings> & { enabled?: boolean };
      const command = s.enabled && s.tokenEnvVar !== undefined ? tokenCommandOf(s as TokenSettings) : null;
      return command ? [{ provider: m.definition.displayName, command }] : [];
    });
    all.push(...tokenCommandRequirements(commands, program => system.tokens.checkProgram(program)));
    return all.filter((need, idx) => all.findIndex(other => other.id === need.id) === idx);
  });

  /** Each tool's last check, kept while it is checked again (its row says `checking…`, and pnpm's stands for npm). */
  const tools = createToolChecks(need => need.check());
  // Each tool is checked once, when it is first needed.
  createEffect(
    on(needs, list => {
      for (const need of list) tools.once(need);
    }),
  );
  /**
   * Enter on a requirement: the tool checked anew (just installed), with the tracked paths read anew (a wrapper just
   * committed). Tools the new paths need come with their own checks.
   */
  const checkAgain = (id: string) => {
    tools.begin(id);
    void readTrackedFiles().then(files => {
      setTrackedFiles(files);
      const need = needs().find(other => other.id === id);
      if (need) tools.run(need);
      else tools.end(id);
    });
  };

  /** A requirement as a menu row, the same row as its checks come in; its text as the tool is needed now. */
  const requirementRows = new Map<string, Extract<SettingItem, { kind: "requirement" }>>();
  const requirementRow = (need: Requirement): SettingItem => {
    const row = requirementRows.get(need.id) ?? {
      kind: "requirement",
      label: need.label,
      check: () => (tools.checking().has(need.id) ? null : (tools.checks().get(need.id) ?? null)),
      neededFor: need.neededFor,
      missing: need.missing,
      recheck: () => checkAgain(need.id),
    };
    // A build file just committed names itself in Java's text.
    row.neededFor = need.neededFor;
    row.missing = need.missing;
    requirementRows.set(need.id, row);
    return row;
  };

  /** Last on the Providers tab. With none needed there is no section. */
  return createMemo<SettingItem[]>(() => {
    const own = shownRequirements(needs(), tools.checks());
    return own.length === 0 ? [] : [{ kind: "header", label: "Requirements" }, ...own.map(requirementRow)];
  });
}
