/** Help dialog and CLI keybind reference: the single source of truth. */

export type HelpTab = "general" | "commands" | "providers";
export type HelpCliSection = "keyboard" | "commands" | "providers";
export type HelpRow =
  | { kind: "binding"; key: string; desc: string; indent?: number }
  | { kind: "section"; label: string }
  | { kind: "spacer" };

export const HELP_TABS: { id: HelpTab; label: string; cliSection: HelpCliSection }[] = [
  { id: "general", label: "General", cliSection: "keyboard" },
  { id: "commands", label: "Commands", cliSection: "commands" },
  { id: "providers", label: "Providers", cliSection: "providers" },
];

type BindingTuple = readonly [key: string, desc: string];

const bindings = (entries: readonly BindingTuple[], indent?: number): HelpRow[] =>
  entries.map(([key, desc]) => (indent ? { kind: "binding", key, desc, indent } : { kind: "binding", key, desc }));

const section = (label: string, entries: readonly BindingTuple[]): HelpRow[] => [
  { kind: "spacer" },
  { kind: "section", label },
  ...bindings(entries, 1),
];

export const providerHelpSection = (label: string, entries: readonly BindingTuple[]): readonly HelpRow[] => [
  { kind: "section", label },
  ...bindings(entries, 1),
  { kind: "spacer" },
];

export const tokenHelpRows = (
  what: string,
  envVar: string,
  example = "a password manager's command",
): readonly BindingTuple[] => [
  [
    "Token from",
    "Where the token comes from: variable (an environment variable) or command (where personal tokens aren't allowed).",
  ],
  ["Token variable", `Environment variable holding ${what}. Default is ${envVar}.`],
  [
    "Command",
    `With Token from command: what prints the token, like ${example}. It runs without a shell, once, and again after the server refused the token. The token stays in memory only.`,
  ],
];

export const cacheCountHelpRow = (items: string): BindingTuple => [
  "Cache count",
  `Maximum cached commit ${items} per repository. Options: 50, 100, 200, 500, 1000. Default 200.`,
];

export const KEYBINDS: Record<HelpTab, HelpRow[]> = {
  general: [
    ...bindings(
      [
        ["/", "Open search mode"],
        [":", "Open command mode"],
        ["?", "Open help dialog"],
        ["b", "Toggle command bar (small terminals)"],
        ["esc", "Back / clear current mode"],
        ["f", "Fetch Git and the open provider"],
        ["ctrl+f", "Fetch and fast-forward"],
        ["m", "Open menu dialog"],
        ["q", "Quit"],
        ["tab", "Next view"],
        ["shift tab", "Previous view"],
        ["drag over text", "Copy it as the mouse is let go (Shift: the terminal's own selection)"],
      ],
      1,
    ),
    ...section("Graph", [
      ["a", "Enter ancestry mode"],
      ["enter", "Open details"],
      ["g", "First commit"],
      ["G", "Last commit"],
      ["p", "Enter path mode"],
      ["shift ←/→", "Switch repository"],
      ["shift ↑/↓", "Jump 10 commits"],
      ["↑/↓  or  j/k", "Navigate commits"],
      ["→  or  l", "Focus details (wide layout)"],
      ["click a node", "Ancestry mode through that commit, or off"],
      ["hover a node", "What every provider has for that commit"],
    ]),
    ...section("Dashboard", [
      ["/", "Filter the events"],
      ["enter", "Wide layout: show the event in its provider's view. Compact: open its details"],
      ["→  or  l", "Focus the event's details (wide layout)"],
      ["o", "Open the run or build in the browser"],
      ["p", "Next mode: most recent, problems first, problems only"],
      ["r", "Read the events again, refresh every enabled provider, and recheck stale Snyk branch tips"],
      ["s", "From compact details: show the event in its provider's view"],
      ["↑/↓  or  j/k", "Navigate events"],
    ]),
    ...section("Details", [
      ["enter", "Activate selected item"],
      ["g", "Top"],
      ["G", "Bottom"],
      ["shift ↑/↓", "Jump 10 items"],
      ["o", "Open the row in the browser"],
      ["v", "Show a package's findings"],
      ["↑/↓  or  j/k", "Navigate items"],
      ["←  or  h", "Previous tab / back"],
      ["→  or  l", "Next tab"],
    ]),
    ...section("Menu", [
      ["enter", "Activate / start edit"],
      ["ctrl+j", "New line in a prompt"],
      ["ctrl+z / ctrl+y", "Undo / redo in a prompt"],
      ["esc", "Close"],
      ["↑/↓", "Move selection"],
      ["↓ in a field", "Open its list"],
      ["←/→  or  h/l", "Switch tabs"],
    ]),
    ...section("Colour theme", [
      ["↑/↓  or  j/k", "Preview themes / scroll Details"],
      ["shift ↑/↓", "Jump 10 themes / scroll 10 rows"],
      ["enter", "Apply theme"],
      ["esc", "Close and discard preview"],
      ["d", "Toggle Details"],
      ["page up/page down", "Page through Details"],
    ]),
    ...section("Help", [
      ["g", "Top"],
      ["G", "Bottom"],
      ["↑/↓  or  j/k", "Scroll help"],
      ["shift ↑/↓", "Scroll 10 rows"],
      ["page up/page down", "Page up / down"],
      ["←/→  or  h/l", "Switch tabs"],
    ]),
    ...section("Diff + Blame", [
      ["b", "Toggle blame"],
      ["c", "Cycle view mode"],
      ["esc", "Close"],
      ["g/G", "Top / bottom"],
      ["space", "Half a page down"],
      ["shift ↑/↓", "Scroll 10 lines"],
      ["v", "Toggle full file view"],
      ["w", "Toggle line wrap"],
      ["↑/↓  or  j/k", "Scroll lines"],
      ["←/→  or  h/l", "Previous / next file"],
    ]),
    ...section("Logs", [
      ["/", "Search"],
      ["n/N", "Next / previous hit"],
      ["c", "Cycle view mode"],
      ["esc", "Clear search / close"],
      ["g/G", "Top / bottom"],
      ["o", "Open in browser"],
      ["r", "Reload"],
      ["space", "Half a page down"],
      ["shift ↑/↓", "Scroll 10 lines"],
      ["w", "Toggle line wrap"],
      ["↑/↓  or  j/k", "Scroll lines"],
      ["←/→  or  h/l", "Previous / next job"],
    ]),
    ...section("Repository selector", [
      ["enter", "Open repository"],
      ["esc", "Back"],
      ["f", "Forget repository"],
      ["shift ↑/↓", "Move 10 repositories"],
      ["↑/↓  or  j/k", "Move selection"],
    ]),
    ...section("Cache", [
      ["enter", "Copy path / confirm"],
      ["e", "Evict repository"],
      ["r", "Reset timer"],
      ["a", "Reset all timers"],
      ["q", "Quit"],
      ["esc", "Cancel / back"],
      ["g/G", "Top / bottom"],
      ["page up/page down", "Page up / down"],
      ["shift ↑/↓", "Move 10 rows"],
      ["↑/↓  or  j/k", "Move selection"],
    ]),
  ],
  commands: bindings([
    [":ancestry", "Highlight first-parent ancestry"],
    [":branches", "Open menu on Branches tab"],
    [":cache", "Open cache overview"],
    [":clear", "Dismiss current status message"],
    [":debug", "Toggle debug dialog"],
    [":fetch", "Fetch Git and the open provider"],
    [":help", "Open help dialog"],
    [":hide <provider>", "Hide a provider's events on the dashboard"],
    [":menu", "Open menu dialog"],
    [":path", "Switch to path mode"],
    [":prompts", "Open menu on Prompts tab"],
    [":providers", "Open menu on Providers tab"],
    [":pull", "Fetch and fast-forward"],
    [":quit", "Quit application"],
    [
      ":reload",
      "Read the settings and Git history again, refresh the open provider (every enabled one on the Dashboard), and recheck stale Snyk branch tips",
    ],
    [":repo", "Open menu on Repository tab"],
    [":search", "Switch to search mode"],
    [":setup", "Open the guided setup"],
    [":show <provider>", "Show a provider's events on the dashboard. Without a provider, all of them"],
    [":switch", "Open repository switcher"],
    [":theme", "Open theme dialog"],
  ]),
  // Each provider's section is its module's (`help`): helpRows lists them.
  providers: [],
};

/** A help tab's rows: on Providers, each provider's section from its module, in the providers' order. */
export function helpRows(tab: HelpTab, modules: readonly { help?: readonly HelpRow[] }[]): readonly HelpRow[] {
  return tab === "providers" ? [...KEYBINDS.providers, ...modules.flatMap(m => m.help ?? [])] : KEYBINDS[tab];
}
