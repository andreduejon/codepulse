import { MouseButton, type ScrollBoxRenderable } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createSignal, For } from "solid-js";
import packageJson from "../../../../package.json";
import { SHIFT_JUMP } from "../../constants";
import { useProviderModules } from "../../context/provider-modules";
import { useT } from "../../hooks/use-t";
import { HELP_TABS, type HelpTab, helpRows } from "../../keybinds";
import { useModalKeys } from "../../keyboard/dispatcher";
import { KeyHint, KeyHintSeparator } from "../key-hint";
import { DialogFooter, DialogOverlay, DialogTitleBar } from "./dialog-chrome";

export default function HelpDialog(_props: Readonly<{ onClose: () => void }>) {
  const t = useT();
  /** Each provider's module: its section of the Providers tab. */
  const providerModules = useProviderModules();
  const renderer = useRenderer();
  const dimensions = useTerminalDimensions();
  const dialogWidth = () => 80;
  const dialogHeight = () => Math.min(Math.floor(dimensions().height * 0.7), dimensions().height - 8);
  const tabBarInnerWidth = () => dialogWidth() - 2 - 8;
  const tabWidth = (idx: number) => {
    const base = Math.floor(tabBarInnerWidth() / HELP_TABS.length);
    const remainder = tabBarInnerWidth() % HELP_TABS.length;
    return base + (idx < remainder ? 1 : 0);
  };

  const [activeTab, setActiveTab] = createSignal<HelpTab>("general");
  const [hoveredTab, setHoveredTab] = createSignal<HelpTab | null>(null);
  let scrollboxRef: ScrollBoxRenderable | undefined;

  const tabIndex = () => HELP_TABS.findIndex(t => t.id === activeTab());

  const prevTab = () => {
    const idx = tabIndex();
    if (idx > 0) setActiveTab(HELP_TABS[idx - 1].id);
  };

  const nextTab = () => {
    const idx = tabIndex();
    if (idx < HELP_TABS.length - 1) setActiveTab(HELP_TABS[idx + 1].id);
  };

  useModalKeys(e => {
    if (e.eventType === "release") return;
    if (e.name === "q") {
      e.preventDefault();
      renderer.destroy();
    } else if (e.name === "escape") {
      e.preventDefault();
      _props.onClose();
    } else if (e.name === "left" || e.name === "h") {
      e.preventDefault();
      prevTab();
    } else if (e.name === "right" || e.name === "l") {
      e.preventDefault();
      nextTab();
    } else if (e.name === "up" || e.name === "k") {
      e.preventDefault();
      scrollboxRef?.scrollBy(e.shift ? -SHIFT_JUMP : -1, "absolute");
    } else if (e.name === "down" || e.name === "j") {
      e.preventDefault();
      scrollboxRef?.scrollBy(e.shift ? SHIFT_JUMP : 1, "absolute");
    } else if (e.name === "g") {
      e.preventDefault();
      scrollboxRef?.scrollTo(e.shift ? Infinity : 0);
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
        <DialogTitleBar title="Help" onClose={_props.onClose} />

        {/* Tab bar — paddingX={4} matches menu-dialog convention (outer=1, inner=4) */}
        <box flexDirection="row" width="100%" paddingX={4} flexShrink={0}>
          <For each={HELP_TABS}>
            {(tab, idx) => {
              const isActive = () => activeTab() === tab.id;
              const lineColor = () => (isActive() ? t().accent : hoveredTab() === tab.id ? t().foreground : t().border);
              const textColor = () =>
                isActive() ? t().accent : hoveredTab() === tab.id ? t().foreground : t().foregroundMuted;
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: TUI tabs also support Left/Right.
                // biome-ignore lint/a11y/useKeyWithMouseEvents: Keyboard-selected tab already uses accent colors.
                <box
                  width={tabWidth(idx())}
                  flexShrink={0}
                  flexGrow={1}
                  flexDirection="column"
                  onMouseOver={() => setHoveredTab(tab.id)}
                  onMouseOut={() => setHoveredTab(null)}
                  onMouseDown={event => {
                    if (event.button !== MouseButton.LEFT) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setActiveTab(tab.id);
                  }}
                >
                  <box border={["top"]} borderStyle="single" borderColor={lineColor()} flexShrink={0} />
                  <box flexDirection="row" justifyContent="center" flexShrink={0}>
                    <text flexShrink={0} wrapMode="none" fg={textColor()}>
                      <strong>{tab.label}</strong>
                    </text>
                  </box>
                  <box border={["top"]} borderStyle="single" borderColor={t().border} flexShrink={0} />
                </box>
              );
            }}
          </For>
        </box>

        {/* Keybind list */}
        <scrollbox
          ref={scrollboxRef}
          flexGrow={1}
          scrollY
          scrollX={false}
          verticalScrollbarOptions={{ visible: false }}
        >
          <box flexDirection="column">
            <For each={helpRows(activeTab(), providerModules)}>
              {row => {
                if (row.kind === "spacer") return <box height={1} />;
                if (row.kind === "section") {
                  return (
                    <box flexDirection="row" width="100%" paddingX={4}>
                      {/* As the Menu's section headers: in the accent colour. */}
                      <text flexGrow={1} wrapMode="none" fg={t().accent}>
                        <strong>{row.label}</strong>
                      </text>
                    </box>
                  );
                }
                return (
                  <box flexDirection="row" width="100%" paddingX={4} alignItems="flex-start">
                    {/* As the Menu's row labels: in the text colour, the headers above them in the accent's. */}
                    <text flexShrink={0} width={28} wrapMode="none" fg={t().foreground}>
                      {row.key}
                    </text>
                    <text flexGrow={1} wrapMode="word" fg={t().foreground}>
                      {row.desc}
                    </text>
                  </box>
                );
              }}
            </For>
          </box>
        </scrollbox>

        <DialogFooter
          left={
            <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
              {`codepulse v${packageJson.version}`}
            </text>
          }
        >
          <KeyHint key="←/→" desc=" switch tab" />
          <KeyHintSeparator />
          <KeyHint key="↑/↓" desc=" scroll" />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
