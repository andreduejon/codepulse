# Themes

Codepulse supports predefined themes and separate custom themes. Custom themes
can inherit a predefined palette or provide a complete standalone definition.

## Choosing and inspecting themes

Open `:theme` to browse the Predefined and Custom sections.

## Predefined themes

| Name | ID |
|------|----|
| Codepulse Original (default) | `codepulse-original` |
| Catppuccin Mocha | `catppuccin-mocha` |
| Tokyo Night | `tokyo-night` |
| Dracula | `dracula` |
| Nord | `nord` |
| One Dark Pro | `one-dark` |
| Gruvbox Dark | `gruvbox` |
| Monokai Pro | `monokai` |
| Ayu Mirage | `ayu-mirage` |
| Synthwave '84 | `synthwave` |
| Rosé Pine | `rose-pine` |
| Olive Garden | `olive-garden` |

Codepulse Original was called OpenCode Original (`open-code-original`): a setting or a custom theme's `base` that
names the old ID gets it. A new setup starts with it; one that saved a theme keeps it.

## Custom themes

Create `themes.json` beside the global `config.json`:

| Platform | File |
|----------|------|
| macOS / Linux | `~/.config/codepulse/themes.json` |
| Windows | `%APPDATA%\codepulse\themes.json` |

The file is a JSON object keyed by unique lowercase kebab-case IDs of at most
64 characters. Predefined IDs are reserved. Each entry has a nonempty printable
`name` of at most 64 characters, optional `base`, and a `colors` object.
A base must be a predefined ID. Custom-to-custom inheritance is not supported.

### Inheriting a predefined palette

```json
{
  "my-mocha": {
    "name": "My Mocha",
    "base": "catppuccin-mocha",
    "colors": {
      "accent": "#89b4fa",
      "graphColors": ["#89b4fa", "#a6e3a1", "#f9e2af"]
    }
  }
}
```

`accent` is the highlight colour in the Git view (selected rows, focused borders);
provider views use their badge background (`githubActionsBg`, …) instead. `gitBg`
colours the Git badge. Built-in themes set `accent` and `gitBg` to the same colour.

Omitted colors inherit from the base. Overrides use the exact configuration
keys below, not the user-friendly labels displayed in Details. Scalar colors must
be `#RRGGBB`. Loaded values are normalized to lowercase. `graphColors` must be
a nonempty array of these HEX values and replaces the whole base array rather
than merging individual entries. Unknown definition or color keys invalidate
the entry.

### Standalone definitions

Omit `base` to create an independent theme. Every color key below is then
required, including `graphColors`. A theme that lacks one is skipped, and Debug
names the missing colors.

```text
background, backgroundPanel, backgroundElement, backgroundElementActive,
foreground, foregroundMuted, border, primary, gitBg, accent,
info, error, warning, success,
severityCritical, severityHigh, severityMedium, severityLow,
graphColors, diffAdded, diffRemoved, diffAddedBg, diffRemovedBg,
githubActionsFg, githubActionsBg, jenkinsFg, jenkinsBg,
snykFg, snykBg, openShiftFg, openShiftBg, sonarFg, sonarBg, dashboardFg, dashboardBg
```

The providers' pairs (`githubActionsFg`/`Bg`, `jenkins…`, `snyk…`, `openShift…`, `sonar…`) may be left out: a provider
without its pair shows in the `accent`, its text in the `background`, so a theme made before a provider still loads.

### What every predefined theme passes

`src/testing/theme-palette.ts` checks each predefined theme, and the test suite fails on one that falls short. The
measures are WCAG 2's contrast ratio and CIEDE2000, the standard colour difference:

- text: 7 on the background, 4.5 on a hovered row; muted text: 4.5 on the background and on a panel; a dimmed badge's
  text: 3
- the accent as text, every badge's text on its fill, a selected row's text in its view's colour, a branch badge on
  each lane colour, and diff text: 4.5
- marks (`✓ ✗ ● !`, the severities' `▲`) and lane lines on the background: 3
- the providers' colours, the statuses' and the severities' each apart by 10, and each lane from the next two
- a selected row's text (the accent) and the warning colour apart by 10, so a warning on that row (a stale scan's
  age, a partial scan's `?`) still shows

`src/testing/theme-color-blind.ts` checks the same pairs as colour blindness sees them (Machado et al. 2009, red-weak,
green-weak and blue-weak, each at its fullest), so no setting is needed for it:

- the statuses, the severities, a diff's added and removed text, and a selected row's text and a warning: apart by
  10, as in normal vision
- the providers' badges and each lane from the next two: apart by 5, since a badge says its name and a lane has its
  place
- blue-weak sight needs half of each (5 and 2.5): it is rare, about one in ten thousand, where one man in twelve sees
  red and green weakly

`bun run scripts/theme-colors.ts <theme>` suggests the smallest changes that make a theme pass: lightness first, the
hue turned at most 15 degrees for a status or severity (a warning stays yellow), and the theme still passing the rest.
Custom themes aren't checked.

## Loading and diagnostics

Themes load at startup. Restart Codepulse after editing `themes.json`. Invalid
entries are skipped independently with diagnostics in `:debug`. A malformed
file does not break predefined themes. A missing or invalid selected custom
theme falls back to the default theme.

The dialog inspects colors but does not edit or export definitions.
