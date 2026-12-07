import { MouseButton, type MouseEvent, type Renderable, type ScrollBoxRenderable } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js";
import packageJson from "../../../package.json";
import { type KnownRepoInfo, REPO_METADATA_MAX_LENGTH } from "../../core/settings/config";
import { appNameSuggestions, groupSuggestions, type Suggestion } from "../../core/settings/suggestions";
import {
  AUTO_REFRESH_MS,
  INTERVAL_OPTIONS,
  MAX_COUNT_OPTIONS,
  MS_TO_LABEL,
  TOOLTIP_DELAY_MS,
  tooltipDelayLabel,
} from "../constants";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { scrollElementIntoView } from "../utils/scroll";
import { truncateCells } from "../utils/terminal-text";
import { wrapWords } from "../utils/wrap-words";
import { DropdownField } from "./dropdown-field";
import { useHoverTip } from "./hover-tip";
import { KeyHint, KeyHintSeparator } from "./key-hint";
import LogoBanner, { LOGO_WIDTH } from "./logo-banner";
import MessageBox from "./message-box";

/** Menu → Repository → Preferences, as the setup offers them: the settings file's names and units. */
export interface SetupPreferences {
  theme: string;
  startView: string;
  pageSize: number;
  showAllBranches: boolean;
  autoRefreshSeconds: number;
  autoFetchSeconds: number;
  autoFastForward: boolean;
  tooltips: boolean;
  tooltipDelayMs: number;
}

/** What the setup writes: an empty group or app name removes it. */
export interface GuidedSetupValues {
  group: string;
  appName: string;
  preferences: SetupPreferences;
  /** Those that differ from what the setup opened with: the app's own show the theme under the cursor meanwhile. */
  changed: Partial<SetupPreferences>;
}

/** A value to pick by its name: a colour theme, a view to start in. */
export interface SetupChoice {
  id: string;
  name: string;
  /** A theme's accent, its swatch in the list. */
  accent?: string;
  /** A theme from the settings file, listed apart under Custom. */
  custom?: boolean;
}

export interface GuidedSetupProps {
  repoPath: string;
  remoteUrl: string;
  /** Every repository with settings: their groups are offered. */
  knownRepos: readonly KnownRepoInfo[];
  /** What this repository has now. */
  saved: { group?: string; appName?: string };
  preferences: SetupPreferences;
  themes: readonly SetupChoice[];
  /** Draws the app in a theme, for a look before it is picked: the setup puts back the one it started with as it closes. */
  previewTheme?: (id: string) => void;
  /** The views turned on: Git, the Dashboard, each provider's. */
  startViews: readonly SetupChoice[];
  /** Opened by itself, on a repository codepulse has no settings for. */
  firstRun: boolean;
  onSave: (values: GuidedSetupValues) => void;
  /** Back to the app, nothing written. */
  onClose: () => void;
}

/** The steps, in order, as the Menu's Repository tab. Each provider's comes later, before Save. */
const STEPS = ["Repository", "Theme", "Preferences", "Save"] as const;
type Step = (typeof STEPS)[number];

/** A row of a step, as the Menu's: what the banner says of it, and how Enter changes it. */
type SetupRow =
  | { kind: "header"; label: string }
  /** Shown whole on its own row, for the banner to explain: nothing to change here. */
  | { kind: "info"; label: string; value: () => string; explanation: string }
  | {
      kind: "text";
      label: string;
      placeholder: string;
      value: () => string;
      set: (value: string) => void;
      suggestions: () => Suggestion[];
      explanation: string;
    }
  /** A colour theme, shown as the cursor reaches it, picked with Enter. */
  | { kind: "theme"; id: string; label: string; accent?: string; explanation: string }
  | {
      kind: "cycle";
      label: string;
      options: readonly string[];
      value: () => string;
      set: (value: string) => void;
      explanation: string;
    }
  | { kind: "toggle"; label: string; value: () => boolean; set: (value: boolean) => void; explanation: string };
type SelectableRow = Exclude<SetupRow, { kind: "header" }>;

/** The value column, right-aligned at the row's end. */
const VALUE_WIDTH = 35;
/** A row's room: the card less its frame and padding, and the row's. */
const ROW_WIDTH = LOGO_WIDTH - 1 - 2 - 8;
/** The banner's text: the banner less its frame, padding and indent, as the card's rows. */
const BANNER_TEXT_WIDTH = LOGO_WIDTH - 1 - 2 - 8;
/** The themes' list: the rest scroll. */
const THEME_LIST_HEIGHT = 12;
/** The lines a step's rows take: a header after the first has an empty line above it. */
const rowsHeight = (rows: readonly SetupRow[]) =>
  rows.reduce((height, row, at) => height + (row.kind === "header" && at > 0 ? 2 : 1), 0);
/** The rows the logo needs above the banner: hidden below, as the cache screen's is. */
const LOGO_MIN_HEIGHT = 38;

const clipLeft = (value: string, width: number) => (value.length <= width ? value : `…${value.slice(-(width - 1))}`);
const nameOf = (choices: readonly SetupChoice[], id: string) => choices.find(choice => choice.id === id)?.name ?? id;
const onOff = (value: boolean) => (value ? "on" : "off");
const intervalLabel = (seconds: number) => MS_TO_LABEL[seconds * 1000] ?? `${seconds}s`;
/** The next option after this one, round. */
/** A value with nothing else to take (Start in with Git the only view): shown, not changed. */
const isFixed = (row: { options: readonly string[] }) => row.options.length < 2;
const nextOption = (options: readonly string[], value: string) =>
  options[(options.indexOf(value) + 1) % options.length] ?? options[0];

/**
 * A guided setup of the repository, a step at a time as the Menu's Repository tab: Repository (its remote and folder,
 * and its labels), Preferences, then Save, which lists what it writes. Nothing is written before Save, and Esc goes back
 * to the app without writing anything. It opens by itself on a repository codepulse has no settings for, and again from
 * Menu → Repository → Guided setup or `:setup`. Drawn as the project list and the cache screen are, its rows as the
 * Menu's: Enter edits a label (with a ▾ list of what other repositories use), picks a theme, cycles a value or flips a
 * switch. The banner above the card explains the row with the keyboard.
 */
export default function GuidedSetup(props: Readonly<GuidedSetupProps>) {
  const t = useT();
  const dimensions = useTerminalDimensions();
  const renderer = useRenderer();
  const hoverTip = useHoverTip();

  const [step, setStep] = createSignal<Step>("Repository");
  const [cursor, setCursor] = createSignal(0);
  const [editing, setEditing] = createSignal(false);
  const [hovered, setHovered] = createSignal<SetupRow | null>(null);
  const [hoveredStep, setHoveredStep] = createSignal<Step | null>(null);
  const [group, setGroup] = createSignal(props.saved.group ?? "");
  const [appName, setAppName] = createSignal(props.saved.appName ?? "");
  /** The preferences as the setup opened: the app's own change with a theme shown, and Save compares with these. */
  const opened: SetupPreferences = untrack(() => ({ ...props.preferences }));
  const [preferences, setPreferences] = createSignal<SetupPreferences>({ ...opened });
  const prefer = <Key extends keyof SetupPreferences>(key: Key, value: SetupPreferences[Key]) =>
    setPreferences(current => ({ ...current, [key]: value }));

  const repositoryRows: SetupRow[] = [
    { kind: "header", label: "Origin" },
    {
      kind: "info",
      label: "Origin",
      value: () => props.remoteUrl || "(none)",
      explanation: "The remote that Fetch remote and Fast-forward use.",
    },
    { kind: "header", label: "Path" },
    {
      kind: "info",
      label: "Path",
      value: () => props.repoPath,
      explanation: "The folder this repository is read from. Its settings are kept by this path.",
    },
    { kind: "header", label: "Labels" },
    {
      kind: "text",
      label: "Group",
      placeholder: "Enter group…",
      value: group,
      set: setGroup,
      suggestions: () => groupSuggestions(props.knownRepos, props.repoPath),
      explanation: "Repositories of one group show side by side above the graph. shift ←/→ switches.",
    },
    {
      kind: "text",
      label: "App name",
      placeholder: "Enter name…",
      value: appName,
      set: setAppName,
      suggestions: () => appNameSuggestions(props.repoPath, props.remoteUrl),
      explanation: "Shown for this repository in place of its folder's name.",
    },
  ];

  const preferenceRows: SetupRow[] = [
    { kind: "header", label: "Preferences" },
    {
      kind: "cycle",
      label: "Start in",
      options: props.startViews.map(view => view.name),
      value: () => nameOf(props.startViews, preferences().startView),
      set: name => prefer("startView", props.startViews.find(view => view.name === name)?.id ?? "git"),
      explanation:
        props.startViews.length > 1
          ? "The view this repository opens in."
          : "The view this repository opens in. Only Git until a provider is turned on.",
    },
    {
      kind: "cycle",
      label: "Page size",
      options: MAX_COUNT_OPTIONS.map(String),
      value: () => String(preferences().pageSize),
      set: value => prefer("pageSize", Number.parseInt(value, 10)),
      explanation: "Commits read at a time. More are read as you scroll.",
    },
    {
      kind: "toggle",
      label: "Show all branches",
      value: () => preferences().showAllBranches,
      set: value => prefer("showAllBranches", value),
      explanation: "Every branch in the graph, or only the one checked out.",
    },
    {
      kind: "cycle",
      label: "Auto refresh",
      options: INTERVAL_OPTIONS,
      value: () => intervalLabel(preferences().autoRefreshSeconds),
      set: value => prefer("autoRefreshSeconds", (AUTO_REFRESH_MS[value] ?? 0) / 1000),
      explanation: "How often the graph reads this repository again. It asks no server.",
    },
    {
      kind: "cycle",
      label: "Auto fetch",
      options: INTERVAL_OPTIONS,
      value: () => intervalLabel(preferences().autoFetchSeconds),
      set: value => prefer("autoFetchSeconds", (AUTO_REFRESH_MS[value] ?? 0) / 1000),
      explanation: "How often new commits are fetched from the remote.",
    },
    {
      kind: "toggle",
      label: "Auto fast-forward",
      value: () => preferences().autoFastForward,
      set: value => prefer("autoFastForward", value),
      explanation: "After each fetch, fast-forwards branches that are only behind, as ctrl+f does.",
    },
    {
      kind: "toggle",
      label: "Tooltips",
      value: () => preferences().tooltips,
      set: value => prefer("tooltips", value),
      explanation: "A badge's or a cut value's whole text under the mouse.",
    },
    {
      kind: "cycle",
      label: "Tooltip delay",
      options: Object.keys(TOOLTIP_DELAY_MS),
      value: () => tooltipDelayLabel(preferences().tooltipDelayMs),
      set: value => prefer("tooltipDelayMs", TOOLTIP_DELAY_MS[value] ?? opened.tooltipDelayMs),
      explanation: "How long the mouse rests before a tooltip opens.",
    },
  ];

  const themeRow = (choice: SetupChoice): SetupRow => ({
    kind: "theme",
    id: choice.id,
    label: choice.name,
    accent: choice.accent,
    explanation: "Each theme shows as the cursor reaches it. Enter picks it for this repository.",
  });
  const custom = props.themes.filter(choice => choice.custom);
  const themeRows: SetupRow[] = [
    { kind: "header", label: "Predefined" },
    ...props.themes.filter(choice => !choice.custom).map(themeRow),
    ...(custom.length > 0 ? [{ kind: "header" as const, label: "Custom" }, ...custom.map(themeRow)] : []),
  ];

  const rows = () =>
    step() === "Repository"
      ? repositoryRows
      : step() === "Theme"
        ? themeRows
        : step() === "Preferences"
          ? preferenceRows
          : [];
  const selectable = () => rows().filter((row): row is SelectableRow => row.kind !== "header");
  const selected = () => selectable()[cursor()];

  /** What Save changes: each value that differs from what this repository has, as before → after. */
  /**
   * Every step as tall as the tallest: the card and the banner above it never move. The themes scroll in their list,
   * and Save can list its header, the group, the app name and each preference.
   */
  const stepHeight = Math.max(
    rowsHeight(repositoryRows),
    Math.min(rowsHeight(themeRows), THEME_LIST_HEIGHT),
    rowsHeight(preferenceRows),
    1 + 2 + Object.keys(opened).length,
  );

  const changes = createMemo(() => {
    const before = opened;
    const after = preferences();
    const all = [
      { label: "Group", before: props.saved.group?.trim() || "none", after: group().trim() || "none" },
      { label: "App name", before: props.saved.appName?.trim() || "none", after: appName().trim() || "none" },
      { label: "Color theme", before: nameOf(props.themes, before.theme), after: nameOf(props.themes, after.theme) },
      {
        label: "Start in",
        before: nameOf(props.startViews, before.startView),
        after: nameOf(props.startViews, after.startView),
      },
      { label: "Page size", before: String(before.pageSize), after: String(after.pageSize) },
      { label: "Show all branches", before: onOff(before.showAllBranches), after: onOff(after.showAllBranches) },
      {
        label: "Auto refresh",
        before: intervalLabel(before.autoRefreshSeconds),
        after: intervalLabel(after.autoRefreshSeconds),
      },
      {
        label: "Auto fetch",
        before: intervalLabel(before.autoFetchSeconds),
        after: intervalLabel(after.autoFetchSeconds),
      },
      { label: "Auto fast-forward", before: onOff(before.autoFastForward), after: onOff(after.autoFastForward) },
      { label: "Tooltips", before: onOff(before.tooltips), after: onOff(after.tooltips) },
      {
        label: "Tooltip delay",
        before: tooltipDelayLabel(before.tooltipDelayMs),
        after: tooltipDelayLabel(after.tooltipDelayMs),
      },
    ];
    return all.filter(change => change.before !== change.after);
  });

  const goTo = (next: Step) => {
    setEditing(false);
    setStep(next);
    // The themes open on the one picked.
    const picked = selectable().findIndex(row => row.kind === "theme" && row.id === preferences().theme);
    setCursor(Math.max(0, picked));
  };

  // The app in the theme under the cursor while the themes are open, else in the one picked. Closing, the setup puts
  // back the theme it started with: Save's settings bring the picked one back, Esc leaves it as it was.
  createEffect(() => {
    const row = selected();
    props.previewTheme?.(row?.kind === "theme" ? row.id : preferences().theme);
  });
  onCleanup(() => props.previewTheme?.(opened.theme));

  let themeList: ScrollBoxRenderable | undefined;
  const rowRefs = new Map<SetupRow, Renderable>();
  createEffect(() => {
    const row = selected();
    const el = row && rowRefs.get(row);
    if (step() === "Theme" && themeList && el) scrollElementIntoView(themeList, el);
  });
  const moveStep = (by: number) => {
    const at = STEPS.indexOf(step()) + by;
    if (at >= 0 && at < STEPS.length) goTo(STEPS[at]);
  };
  const save = () => {
    const after = preferences();
    const changed = Object.fromEntries(
      Object.entries(after).filter(([key, value]) => opened[key as keyof SetupPreferences] !== value),
    ) as Partial<SetupPreferences>;
    props.onSave({ group: group().trim(), appName: appName().trim(), preferences: after, changed });
  };

  /** Enter on a row: a label or a theme opens its field, a value cycles, a switch flips. Information stays. */
  const activate = (row: SelectableRow | undefined) => {
    if (!row) return;
    if (row.kind === "text") setEditing(true);
    else if (row.kind === "theme") prefer("theme", row.id);
    else if (row.kind === "cycle") row.set(nextOption(row.options, row.value()));
    else if (row.kind === "toggle") row.set(!row.value());
  };

  // While a value is edited, its field has the keys (it is newer, and modal).
  useModalKeys(event => {
    if (event.eventType === "release") return;
    const own = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.name === "escape") {
      own();
      props.onClose();
    } else if (event.name === "q" && !editing()) {
      // A field being edited types it: its own keys come first.
      own();
      renderer.destroy();
    } else if (event.name === "tab") {
      own();
      moveStep(event.shift ? -1 : 1);
    } else if ((event.name === "down" || event.name === "up") && selectable().length > 0) {
      own();
      const count = selectable().length;
      setCursor(at => (at + (event.name === "down" ? 1 : count - 1)) % count);
    } else if (event.name === "return") {
      own();
      if (step() === "Save") save();
      else activate(selected());
    }
  });

  /** The banner above the card: what the row with the keyboard is for, or what Save does. */
  const saveExplanation = props.firstRun
    ? "Writes the changes. Until then, this setup opens with this repository."
    : "Writes the changes. Esc leaves without saving.";
  /** The banner's text lines: as many as the longest explanation takes, so the card under it never moves. */
  const bannerLines = Math.max(
    ...[...repositoryRows, ...themeRows, ...preferenceRows].map(row =>
      row.kind === "header" ? 1 : wrapWords(row.explanation, BANNER_TEXT_WIDTH).length,
    ),
    wrapWords(saveExplanation, BANNER_TEXT_WIDTH).length,
  );
  const banner = () => {
    const row = selected();
    const [title, explanation] =
      step() !== "Save" && row
        ? [row.kind === "theme" ? "Color theme" : row.label, row.explanation]
        : ["Save", saveExplanation];
    const lines = wrapWords(explanation, BANNER_TEXT_WIDTH);
    // A blank line is a space: an empty one takes no room.
    return { title, message: [...lines, ...Array(bannerLines - lines.length).fill(" ")].join("\n") };
  };

  const footer = (): { key: string; desc: string; run?: () => void }[] => {
    if (editing()) {
      const row = selected();
      const listed = row?.kind === "text" && row.suggestions().length > 0;
      return [
        { key: "enter", desc: " confirm" },
        ...(listed ? [{ key: "↓", desc: " suggestions" }] : []),
        { key: "esc", desc: " cancel" },
      ];
    }
    const back = { key: "esc", desc: " back", run: props.onClose };
    // As the project list and the cache screen: nothing is written.
    const quit = { key: "q", desc: " quit", run: () => renderer.destroy() };
    const at = STEPS.indexOf(step());
    const previous = STEPS[at - 1];
    const next = STEPS[at + 1];
    const steps = [
      ...(next ? [{ key: "tab", desc: ` ${next}`, run: () => goTo(next) }] : []),
      ...(previous ? [{ key: "shift tab", desc: ` ${previous}`, run: () => goTo(previous) }] : []),
    ];
    if (step() === "Save") return [{ key: "enter", desc: " save", run: save }, ...steps, back, quit];
    const row = selected();
    const enter =
      row?.kind === "text"
        ? [{ key: "enter", desc: " edit", run: () => activate(row) }]
        : (row?.kind === "cycle" && !isFixed(row)) || row?.kind === "toggle"
          ? [{ key: "enter", desc: " change", run: () => activate(row) }]
          : row?.kind === "theme"
            ? [{ key: "enter", desc: " pick", run: () => activate(row) }]
            : [];
    return [...steps, ...enter, back, quit];
  };

  /** A row's columns as the Menu draws them: the label, then the value right-aligned. */
  const columns = (label: string, labelColor: () => string, value: JSX.Element) => (
    <>
      <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={labelColor()}>
        {label}
      </text>
      <box width={VALUE_WIDTH} flexShrink={0} flexDirection="row" justifyContent="flex-end">
        {value}
      </box>
    </>
  );

  /** A value, read as it changes: Enter cycles it in place. */
  const valueText = (text: () => string, color: () => string = () => t().foreground) => (
    <text selectable={false} wrapMode="none" fg={color()}>
      {clipLeft(text(), VALUE_WIDTH)}
    </text>
  );

  const renderRow = (row: SetupRow, first: boolean) => {
    if (row.kind === "header")
      return (
        <box flexDirection="column" paddingX={4}>
          <Show when={!first}>
            <box height={1} />
          </Show>
          <text wrapMode="none" fg={t().accent}>
            <strong>{row.label}</strong>
          </text>
        </box>
      );
    const isSelected = () => selected() === row;
    const edited = () => isSelected() && editing();
    /** A value cut to its column, whole: under the mouse in a tooltip. */
    const whole = (): string | null => {
      const [value, room] =
        row.kind === "info"
          ? [row.value(), ROW_WIDTH]
          : row.kind === "text"
            ? [row.value(), VALUE_WIDTH]
            : ["", VALUE_WIDTH];
      return !edited() && value.length > room ? value : null;
    };
    const labelColor = () => (isSelected() ? t().accent : t().foreground);
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: ↑/↓ and Enter do the same from the keyboard.
      // biome-ignore lint/a11y/useKeyWithMouseEvents: ↑/↓ and Enter do the same from the keyboard.
      <box
        ref={(el: Renderable) => rowRefs.set(row, el)}
        flexDirection="row"
        height={1}
        paddingX={4}
        // As the Menu's: an edited row in the active colour, its input the same.
        backgroundColor={
          edited() ? t().backgroundElementActive : isSelected() || hovered() === row ? t().backgroundElement : undefined
        }
        onMouseOver={(event: MouseEvent) => {
          setHovered(row);
          const text = whole();
          hoverTip(event.target, text ? { text } : null);
        }}
        onMouseOut={() => {
          setHovered(null);
          hoverTip(null);
        }}
        onMouseDown={(event: MouseEvent) => {
          if (event.button !== MouseButton.LEFT || edited()) return;
          // Kept here, as the Menu's rows keep theirs: a click changes the row, it selects no text.
          event.stopPropagation();
          event.preventDefault();
          // A click on the selected row changes it, as Enter does. Another's selects it.
          if (isSelected()) activate(row);
          else {
            setEditing(false);
            setCursor(selectable().indexOf(row));
          }
        }}
      >
        <Switch>
          <Match when={row.kind === "info" && row}>
            {info => (
              <text
                selectable={false}
                flexGrow={1}
                wrapMode="none"
                fg={isSelected() ? t().foreground : t().foregroundMuted}
              >
                {clipLeft(info().value(), ROW_WIDTH)}
              </text>
            )}
          </Match>
          <Match when={edited() && row.kind === "text" && row}>
            {field => (
              <>
                <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={t().accent}>
                  {field().label}
                </text>
                <DropdownField
                  initial={field().value()}
                  placeholder={field().placeholder}
                  maxLength={REPO_METADATA_MAX_LENGTH}
                  width={VALUE_WIDTH}
                  suggestions={field().suggestions()}
                  onSubmit={value => {
                    field().set(value.trim());
                    setEditing(false);
                  }}
                  onCancel={() => setEditing(false)}
                />
              </>
            )}
          </Match>
          <Match when={row.kind === "text" && row}>
            {text =>
              columns(
                text().label,
                labelColor,
                valueText(
                  () => text().value() || text().placeholder,
                  () => (text().value() ? t().foreground : t().foregroundMuted),
                ),
              )
            }
          </Match>
          <Match when={row.kind === "theme" && row}>
            {theme => {
              const picked = () => preferences().theme === theme().id;
              const lit = () => isSelected() || hovered() === row;
              return (
                <>
                  <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={labelColor()}>
                    {theme().label}
                  </text>
                  {/* As the theme dialog's: the picked one ✓ in its accent, the one under the cursor a swatch of it. */}
                  <text selectable={false} flexShrink={0} wrapMode="none" fg={theme().accent ?? t().accent}>
                    {"  "}
                    <span
                      style={{
                        fg: picked() ? t().background : undefined,
                        bg: picked() ? (theme().accent ?? t().accent) : undefined,
                      }}
                    >
                      {picked() ? "✓" : lit() ? "█" : " "}
                    </span>
                  </text>
                </>
              );
            }}
          </Match>
          <Match when={row.kind === "cycle" && row}>
            {cycle =>
              columns(
                cycle().label,
                labelColor,
                isFixed(cycle())
                  ? valueText(cycle().value, () => t().foregroundMuted)
                  : valueText(() => `[${cycle().value()}]`),
              )
            }
          </Match>
          <Match when={row.kind === "toggle" && row}>
            {toggle =>
              columns(
                toggle().label,
                labelColor,
                valueText(() => `[${onOff(toggle().value())}]`),
              )
            }
          </Match>
        </Switch>
      </box>
    );
  };

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <Show when={dimensions().height >= LOGO_MIN_HEIGHT}>
          <LogoBanner />
          <box height={2} />
        </Show>

        <box width={LOGO_WIDTH}>
          <MessageBox kind="info" title={banner().title} message={banner().message} />
        </box>
        <box height={1} />

        <box
          width={LOGO_WIDTH}
          flexDirection="column"
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().accent}
        >
          <box flexDirection="row" height={1} paddingX={4}>
            <For each={STEPS}>
              {(name, at) => {
                const current = () => step() === name;
                const lit = () => !current() && hoveredStep() === name;
                return (
                  <>
                    <Show when={at() > 0}>
                      <text wrapMode="none"> </text>
                    </Show>
                    {/* biome-ignore lint/a11y/noStaticElementInteractions: tab and shift tab move between steps. */}
                    {/* biome-ignore lint/a11y/useKeyWithMouseEvents: tab and shift tab move between steps. */}
                    <box
                      backgroundColor={
                        current() ? t().accent : lit() ? t().backgroundElementActive : t().backgroundElement
                      }
                      onMouseOver={() => setHoveredStep(name)}
                      onMouseOut={() => setHoveredStep(null)}
                      onMouseDown={(event: MouseEvent) => {
                        if (event.button !== MouseButton.LEFT) return;
                        event.stopPropagation();
                        goTo(name);
                      }}
                    >
                      <text
                        selectable={false}
                        wrapMode="none"
                        fg={current() ? t().background : lit() ? t().foreground : t().foregroundMuted}
                      >
                        {current() ? <strong>{` ${name} `}</strong> : ` ${name} `}
                      </text>
                    </box>
                  </>
                );
              }}
            </For>
          </box>
          <box height={1} />

          {/* Every step as tall as the tallest, the themes' list: the card and the banner above it never move. */}
          <box height={stepHeight} flexShrink={0} flexDirection="column" overflow="hidden">
            <Show
              when={step() === "Theme"}
              fallback={<For each={rows()}>{(row, at) => renderRow(row, at() === 0)}</For>}
            >
              {/* More themes than the card holds: they scroll, the cursor's in view. */}
              <scrollbox
                ref={themeList}
                height={THEME_LIST_HEIGHT}
                scrollY
                scrollX={false}
                verticalScrollbarOptions={{ visible: false }}
              >
                <box flexDirection="column">
                  <For each={rows()}>{(row, at) => renderRow(row, at() === 0)}</For>
                </box>
              </scrollbox>
            </Show>

            <Show when={step() === "Save"}>
              <box paddingX={4}>
                <text wrapMode="none" fg={t().accent}>
                  <strong>Changes</strong>
                </text>
              </box>
              <Show
                when={changes().length > 0}
                fallback={
                  <box paddingX={4}>
                    <text wrapMode="none" fg={t().foregroundMuted}>
                      Nothing to change
                    </text>
                  </box>
                }
              >
                <For each={changes()}>
                  {change => (
                    <box flexDirection="row" height={1} paddingX={4}>
                      <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={t().foreground}>
                        {change.label}
                      </text>
                      <box width={VALUE_WIDTH} flexShrink={0} flexDirection="row" justifyContent="flex-end">
                        <text wrapMode="none" fg={t().foregroundMuted}>
                          {`${truncateCells(change.before, 14)}  →  `}
                          <span style={{ fg: t().foreground }}>{truncateCells(change.after, VALUE_WIDTH - 19)}</span>
                        </text>
                      </box>
                    </box>
                  )}
                </For>
              </Show>
            </Show>
          </box>

          <box height={1} />
          <box flexDirection="row" paddingX={4}>
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        <box height={1} />
        <box flexDirection="row" width={LOGO_WIDTH} height={1}>
          <box flexGrow={1} />
          <For each={footer()}>
            {(hint, at) => (
              <>
                <Show when={at() > 0}>
                  <KeyHintSeparator />
                </Show>
                <KeyHint key={hint.key} desc={hint.desc} onClick={hint.run} />
              </>
            )}
          </For>
        </box>
      </box>
    </box>
  );
}
