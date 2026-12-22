import type { Renderable, ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { SHIFT_JUMP } from "../../constants";
import { themes as predefinedThemes, type Theme, themeNames, useTheme } from "../../context/theme";
import { useQuit } from "../../hooks/use-quit";
import { useScrollMore } from "../../hooks/use-scroll-more";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { useModalKeys } from "../../keyboard/dispatcher";
import { onClick } from "../../utils/click";
import {
  scheduleScrollAfterLayout,
  scrollElementIntoView,
  scrollIndexedItemIntoView,
  useScrollSchedule,
} from "../../utils/scroll";
import { cutTo, FitText } from "../fit-text";
import { KeyHint, KeyHintSeparator } from "../key-hint";
import MoreMarker from "../more-marker";
import { DialogFooter, DialogOverlay, DialogTitleBar, getStandardDialogFrame, NOT_SAVED } from "./dialog-chrome";

const colorLabels: Record<Exclude<keyof Theme, "name" | "graphColors">, string> = {
  background: "Background",
  backgroundPanel: "Panel background",
  backgroundElement: "Element background",
  backgroundElementActive: "Active element",
  foreground: "Text",
  foregroundMuted: "Muted text",
  border: "Border",
  primary: "Primary",
  gitBg: "Git badge background",
  accent: "Accent",
  info: "Info",
  error: "Error",
  warning: "Warning",
  success: "Success",
  severityCritical: "Critical severity",
  severityHigh: "High severity",
  severityMedium: "Medium severity",
  severityLow: "Low severity",
  diffAdded: "Added text",
  diffRemoved: "Removed text",
  diffAddedBg: "Added background",
  diffRemovedBg: "Removed background",
  githubActionsFg: "GitHub text",
  githubActionsBg: "GitHub background",
  jenkinsFg: "Jenkins text",
  jenkinsBg: "Jenkins background",
  snykFg: "Snyk text",
  snykBg: "Snyk background",
  openShiftFg: "OpenShift text",
  openShiftBg: "OpenShift background",
  sonarFg: "Sonar text",
  sonarBg: "Sonar background",
  dashboardFg: "Dashboard text",
  dashboardBg: "Dashboard background",
};

export function ThemeSwatch(
  props: Readonly<{
    picked: boolean;
    lit: boolean;
    accent: string;
    bg: string;
    idleFg?: string;
    selectable?: boolean;
  }>,
) {
  return (
    <text
      selectable={props.selectable}
      flexShrink={0}
      wrapMode="none"
      fg={props.lit || props.picked ? props.accent : (props.idleFg ?? props.accent)}
    >
      {"  "}
      <span
        style={{
          fg: props.picked ? props.bg : undefined,
          bg: props.picked ? props.accent : undefined,
        }}
      >
        {props.picked ? "✓" : props.lit ? "█" : " "}
      </span>
    </text>
  );
}

const SCROLL_PROPS = {
  flexGrow: 1,
  flexShrink: 1,
  minHeight: 0,
  scrollY: true,
  scrollX: false,
  verticalScrollbarOptions: { visible: false },
} as const;

export default function ThemeDialog(
  props: Readonly<{
    onClose: () => void;
    /** Saves the theme chosen: false when the settings file couldn't take it (it holds for this session only). */
    onSelect?: (name: string) => boolean | undefined;
  }>,
) {
  const quit = useQuit();
  const { theme, setTheme, themeName, themes, customThemes } = useTheme();
  const themeOptions = [
    ...themeNames.map(key => ({ key, name: themes[key].name })),
    ...customThemes.map(custom => ({ key: custom.id, name: custom.theme.name })),
  ];
  const customTheme = () => customThemes.find(custom => custom.id === themeName());
  const baseLabel = () => {
    const base = customTheme()?.base;
    return base ? `${predefinedThemes[base].name} (${base})` : "none (standalone)";
  };
  const t = () => theme();
  const dimensions = useTerminalDimensions();
  const [showDetails, setShowDetails] = createSignal(false);
  const [hoveredTheme, setHoveredTheme] = createSignal<string | null>(null);
  const dialogWidth = () => Math.min(72, dimensions().width - 4);
  const dialogHeight = () => Math.min(32, getStandardDialogFrame(dimensions()).height);
  const palette = createMemo(() => {
    const custom = customTheme();
    const base = custom?.base ? predefinedThemes[custom.base] : undefined;
    // Use stored theme (not provider-aware view which swaps `accent`).
    return Object.entries(themes[themeName()] ?? theme()).flatMap(([field, value]) => {
      if (field === "name") return [];
      const overridden = base !== undefined && custom?.overrides.includes(field as Exclude<keyof Theme, "name">);
      const baseValue = base?.[field as keyof Theme];
      // A color is changed only when it differs from the base: graph colors are one override but compare one by one,
      // and an override that repeats the base value changes nothing. `baseHex` is the old value, when there is one.
      const entry = (label: string, hex: string, old: string | undefined) => {
        const changed = !!overridden && old?.toLowerCase() !== hex.toLowerCase();
        return { label, hex, changed, baseHex: changed ? old : undefined };
      };
      return Array.isArray(value)
        ? value.map((hex, i) =>
            entry(`Graph colour ${i + 1}`, hex, Array.isArray(baseValue) ? baseValue[i] : undefined),
          )
        : [
            entry(
              colorLabels[field as keyof typeof colorLabels],
              value,
              typeof baseValue === "string" ? baseValue : undefined,
            ),
          ];
    });
  });

  const originalTheme = themeName();
  const [savedTheme, setSavedTheme] = createSignal(originalTheme);
  const [notSaved, setNotSaved] = createSignal(false);
  // Discard only previews; selections already saved remain active on close.
  onCleanup(() => setTheme(savedTheme()));

  const [cursor, setCursor] = createSignal(
    Math.max(
      // Initialize cursor to the currently selected theme
      themeOptions.findIndex(o => o.key === originalTheme),
      0,
    ),
  );
  let scrollboxRef: ScrollBoxRenderable | undefined;
  let detailsRef: ScrollBoxRenderable | undefined;
  /** Follows the list, or the details while they show: each is a new scrollbox. */
  const scrollMore = useScrollMore();
  const itemRefs: Renderable[] = [];

  // Preview theme when cursor changes
  createEffect(() => {
    const opt = themeOptions[cursor()];
    if (opt) setTheme(opt.key);
  });
  /** The selected theme's row in view once laid out: the list shown again after the details, or shrunk, has its rows' places only then. */
  const listSchedule = useScrollSchedule();
  const showSelected = () =>
    scheduleScrollAfterLayout(listSchedule, () => {
      const row = itemRefs[cursor()];
      return showDetails() || !scrollboxRef || !row || scrollElementIntoView(scrollboxRef, row);
    });
  createEffect(() => {
    if (showDetails()) return;
    scrollIndexedItemIntoView(scrollboxRef, itemRefs, cursor());
    showSelected();
  });
  onCleanup(() => scrollboxRef?.viewport.off("resize", showSelected));

  const moveCursor = (delta: number) => setCursor(c => Math.max(0, Math.min(themeOptions.length - 1, c + delta)));
  const selectTheme = () => {
    setNotSaved(props.onSelect?.(themeName()) === false);
    setSavedTheme(themeName());
  };

  useModalKeys(e => {
    if (e.eventType === "release") return;
    switch (e.name) {
      case "q":
        e.preventDefault();
        quit();
        break;
      case "escape":
        e.preventDefault();
        props.onClose();
        break;
      case "down":
      case "j":
      case "up":
      case "k": {
        e.preventDefault();
        const step = (e.name === "down" || e.name === "j" ? 1 : -1) * (e.shift ? SHIFT_JUMP : 1);
        if (showDetails()) detailsRef?.scrollBy(step, "absolute");
        else moveCursor(step);
        break;
      }
      case "return":
        e.preventDefault();
        selectTheme();
        break;
      case "d":
        e.preventDefault();
        setShowDetails(v => !v);
        break;
      case "pageup":
      case "pagedown":
        if (showDetails() && detailsRef) {
          e.preventDefault();
          detailsRef.scrollBy((e.name === "pageup" ? -1 : 1) * detailsRef.viewport.height, "absolute");
        }
        break;
    }
  });

  return (
    <DialogOverlay>
      <box
        width={dialogWidth()}
        height={dialogHeight()}
        backgroundColor={t().background}
        flexDirection="column"
        paddingX={1}
        paddingY={1}
      >
        <DialogTitleBar title="Colour theme" onClose={props.onClose} />

        <Show when={!showDetails()}>
          <scrollbox
            ref={box => {
              scrollboxRef = box;
              scrollMore.attach(box);
              box.viewport.on("resize", showSelected);
            }}
            {...SCROLL_PROPS}
          >
            <box flexDirection="column">
              <For each={themeOptions}>
                {(opt, optIndex) => {
                  const isApplied = () => savedTheme() === opt.key;
                  const isHighlighted = () => cursor() === optIndex() || hoveredTheme() === opt.key;
                  return (
                    <>
                      <Show when={optIndex() === 0 || optIndex() === themeNames.length}>
                        <Show when={optIndex() === themeNames.length}>
                          <box height={1} flexShrink={0} />
                        </Show>
                        <box width="100%" paddingX={4} flexShrink={0}>
                          <text wrapMode="none" fg={t().accent}>
                            <strong>{optIndex() === 0 ? "Predefined" : "Custom"}</strong>
                          </text>
                        </box>
                      </Show>
                      <box
                        ref={(el: Renderable) => {
                          itemRefs[optIndex()] = el;
                        }}
                        flexDirection="row"
                        width="100%"
                        paddingX={4}
                        backgroundColor={isHighlighted() ? t().backgroundElement : undefined}
                        onMouseOver={() => setHoveredTheme(opt.key)}
                        onMouseOut={() => setHoveredTheme(null)}
                        // As the mouse is let go, and not after a drag over the row: that copies its text.
                        {...onClick(
                          () => {
                            setCursor(optIndex());
                            setTheme(opt.key);
                            selectTheme();
                          },
                          { stop: true },
                        )}
                      >
                        <FitText fg={isHighlighted() ? t().accent : t().foreground}>
                          {width => cutTo(opt.name, width)}
                        </FitText>
                        <ThemeSwatch
                          picked={isApplied()}
                          lit={isHighlighted()}
                          accent={themes[opt.key].accent}
                          bg={themes[opt.key].background}
                          idleFg={t().backgroundPanel}
                        />
                      </box>
                    </>
                  );
                }}
              </For>
            </box>
          </scrollbox>
        </Show>

        <Show when={showDetails()}>
          {/* Clipped, so details that do not fit a small terminal never draw over the footer */}
          <box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0} paddingX={4} overflow="hidden">
            <box flexDirection="row" width="100%" flexShrink={0}>
              <box flexDirection="row" flexGrow={1} minWidth={0}>
                <FitText fg={t().accent}>{width => <strong>{cutTo(t().name, width)}</strong>}</FitText>
              </box>
              <ThemeSwatch
                picked={savedTheme() === themeName()}
                lit
                accent={themes[themeName()].accent}
                bg={themes[themeName()].background}
              />
            </box>
            <box flexDirection="row" width="100%" flexShrink={0} paddingRight={2}>
              <text flexGrow={1} wrapMode="none" fg={t().foregroundMuted}>
                id
              </text>
              <text flexShrink={1} maxWidth="90%" wrapMode="word" selectable fg={t().foregroundMuted}>
                {themeName()}
              </text>
            </box>
            <Show when={customTheme()}>
              <box flexDirection="row" width="100%" flexShrink={0} paddingRight={2}>
                <text flexGrow={1} wrapMode="none" fg={t().foregroundMuted}>
                  base
                </text>
                <text flexShrink={0} wrapMode="none" selectable fg={t().foregroundMuted}>
                  {baseLabel()}
                </text>
              </box>
            </Show>
            <box height={1} flexShrink={0} />
            <scrollbox
              ref={box => {
                detailsRef = box;
                scrollMore.attach(box);
              }}
              {...SCROLL_PROPS}
            >
              <box flexDirection="column">
                <For each={palette()}>
                  {entry => (
                    <box flexDirection="row" width="100%">
                      {/* A changed color: label and new value in normal text, the old value muted before → */}
                      <text flexGrow={1} wrapMode="none" fg={entry.changed ? t().foreground : t().foregroundMuted}>
                        {entry.label.toLowerCase()}
                      </text>
                      <text flexShrink={0} wrapMode="none" selectable fg={t().foregroundMuted}>
                        {entry.baseHex !== undefined ? `${entry.baseHex} → ` : ""}
                        <span style={{ fg: entry.changed ? t().foreground : t().foregroundMuted }}>{entry.hex}</span>{" "}
                        <span style={{ fg: entry.hex }}>█</span>
                      </text>
                    </box>
                  )}
                </For>
              </box>
            </scrollbox>
          </box>
        </Show>

        {/* Navigation footer */}
        <DialogFooter
          left={
            <Show when={notSaved()} fallback={<MoreMarker text={scrollMore.more()} />}>
              <text wrapMode="none" fg={t().error}>
                {NOT_SAVED}
              </text>
            </Show>
          }
        >
          <KeyHint key="enter" desc=" select" onClick={selectTheme} />
          <KeyHintSeparator />
          <KeyHint key="↑/↓" desc={showDetails() ? " scroll" : " navigate"} />
          <KeyHintSeparator />
          <KeyHint key="d" desc={showDetails() ? " themes" : " details"} onClick={() => setShowDetails(v => !v)} />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
