import { HELP_TABS, helpRows } from "../tui/keybinds";
import type { AnyProviderModule } from "../tui/providers/module";

/** `codepulse scan`'s usage: the app's help shows it, and `codepulse scan --help` alone, without the app's modules. */
const SCAN_HELP = [
  "  codepulse scan [path]… --snyk [--branch <name>]… [--fetch]",
  "  codepulse scan --all --snyk [--branch <name>]… [--fetch]",
  "",
  "  Scans each branch tip that has no Snyk scan yet into the cache codepulse reads, so it shows when codepulse opens.",
  "  For cron, launchd or Task Scheduler. One line per branch. Exits 0 when clean, 1 with findings, 2 when a scan",
  "  failed. The token comes from Snyk's settings: a command must not ask for anything, and a variable must be set",
  "  where the scan runs. A branch whose upstream is at another commit has that tip scanned too, on a line of its own.",
  "",
  "  --snyk                 Scans with Snyk (required)",
  "  --all                  Every repository opened in codepulse that has Snyk on and branches to scan",
  "  --branch <name>        A branch to scan instead of those under Branches in Menu → Providers → Snyk (repeatable)",
  "  --fetch                Fetches every remote first",
];

/** Print `codepulse scan`'s usage: to stdout unless given where. */
export function printScanHelp(print: (text: string) => void = console.log) {
  print(["USAGE:", ...SCAN_HELP].join("\n"));
}

/** Print the CLI usage text to stdout, with the keys of these providers. */
export function printHelp(providerModules: readonly AnyProviderModule[] = []) {
  const KEY_COL = 38;

  const renderTab = (tab: (typeof HELP_TABS)[number], includeHeader = true) => {
    const header = `  ${tab.label.toUpperCase()}`;
    const rows = helpRows(tab.id, providerModules)
      .map(row => {
        if (row.kind === "section") return `  ${row.label.toUpperCase()}`;
        if (row.kind === "spacer") return "";
        const key = `${"  ".repeat(row.indent ?? 0)}${row.key}`;
        return `  ${key.padEnd(KEY_COL)} ${row.desc}`;
      })
      .join("\n");
    return includeHeader ? `${header}\n${rows}` : rows;
  };

  const keyboardSections = HELP_TABS.filter(tab => tab.cliSection === "keyboard")
    .map(tab => renderTab(tab))
    .join("\n\n");
  const commandSections = HELP_TABS.filter(tab => tab.cliSection === "commands")
    .map(tab => renderTab(tab, false))
    .join("\n\n");
  const providerSections = HELP_TABS.filter(tab => tab.cliSection === "providers")
    .map(tab => renderTab(tab, false))
    .join("\n\n");

  const lines = [
    "codepulse - A terminal git graph visualizer that is read-only by default",
    "",
    "USAGE:",
    "  codepulse [path]",
    "",
    "SCAN:",
    ...SCAN_HELP,
    "",
    "ARGUMENTS:",
    "  path                   Path to git repository (default: current directory)",
    "",
    "OPTIONS:",
    "  -h, --help             Show help message",
    "  -v, --version          Show version",
    "",
    "KEYBOARD SHORTCUTS:",
    keyboardSections,
    "",
    "COMMANDS:",
    commandSections,
    "",
    "PROVIDERS:",
    providerSections,
  ];

  console.log(lines.join("\n"));
}
