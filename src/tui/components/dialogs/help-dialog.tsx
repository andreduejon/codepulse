import type { ScrollBoxRenderable } from "@opentui/core";
import { createSignal, For, Show } from "solid-js";
import packageJson from "../../../../package.json";
import { SHIFT_JUMP } from "../../constants";
import { useProviderModules } from "../../context/provider-modules";
import { useQuit } from "../../hooks/use-quit";
import { useScrollMore } from "../../hooks/use-scroll-more";
import { useT } from "../../hooks/use-t";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { HELP_TABS, type HelpTab, helpRows } from "../../keybinds";
import { useModalKeys } from "../../keyboard/dispatcher";
import { KeyHintList, KeyHintSeparator } from "../key-hint";
import MoreMarker from "../more-marker";
import { DialogFooter, DialogOverlay, DialogTabs, DialogTitleBar, listDialogHeight } from "./dialog-chrome";

export default function HelpDialog(props: Readonly<{ onClose: () => void }>) {
  const t = useT();
  /** Each provider's module: its section of the Providers tab. */
  const providerModules = useProviderModules();
  const quit = useQuit();
  const dimensions = useTerminalDimensions();
  const dialogWidth = 80;
  const dialogHeight = () => listDialogHeight(dimensions());
  const [activeTab, setActiveTab] = createSignal<HelpTab>("general");
  let scrollboxRef: ScrollBoxRenderable | undefined;
  const scrollMore = useScrollMore();

  /** Another tab starts at its top. */
  const selectTab = (tab: HelpTab) => {
    if (tab === activeTab()) return;
    setActiveTab(tab);
    scrollboxRef?.scrollTo(0);
  };
  const moveTab = (delta: -1 | 1) => {
    const next = HELP_TABS[HELP_TABS.findIndex(tab => tab.id === activeTab()) + delta];
    if (next) selectTab(next.id);
  };

  useModalKeys(e => {
    if (e.eventType === "release") return;
    if (e.name === "q") {
      e.preventDefault();
      quit();
    } else if (e.name === "escape") {
      e.preventDefault();
      props.onClose();
    } else if (e.name === "left" || e.name === "h") {
      e.preventDefault();
      moveTab(-1);
    } else if (e.name === "right" || e.name === "l") {
      e.preventDefault();
      moveTab(1);
    } else if (e.name === "up" || e.name === "k" || e.name === "down" || e.name === "j") {
      e.preventDefault();
      scrollboxRef?.scrollBy((e.name === "up" || e.name === "k" ? -1 : 1) * (e.shift ? SHIFT_JUMP : 1), "absolute");
    } else if (e.name === "pageup" || e.name === "pagedown") {
      e.preventDefault();
      scrollboxRef?.scrollBy(e.name === "pageup" ? -1 : 1, "viewport");
    } else if (e.name === "g") {
      e.preventDefault();
      scrollboxRef?.scrollTo(e.shift ? Infinity : 0);
    }
  });

  return (
    <DialogOverlay>
      <box
        width={dialogWidth}
        height={dialogHeight()}
        backgroundColor={t().background}
        flexDirection="column"
        paddingX={1}
        paddingY={1}
      >
        <DialogTitleBar title="Help" onClose={props.onClose} />
        <DialogTabs tabs={HELP_TABS} active={activeTab()} dialogWidth={dialogWidth} onSelect={selectTab} />

        {/* Keybind list */}
        <scrollbox
          ref={box => {
            scrollboxRef = box;
            scrollMore.attach(box);
          }}
          flexGrow={1}
          scrollY
          scrollX={false}
          verticalScrollbarOptions={{ visible: false }}
        >
          <box flexDirection="column">
            <For each={helpRows(activeTab(), providerModules)}>
              {row => {
                if (row.kind === "spacer") return <box height={1} />;
                if (row.kind === "section")
                  return (
                    <box flexDirection="row" width="100%" paddingX={4}>
                      {/* As the Menu's section headers: in the accent colour. */}
                      <text flexGrow={1} wrapMode="none" fg={t().accent}>
                        <strong>{row.label}</strong>
                      </text>
                    </box>
                  );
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
            // Which way the tab has more, then the version: at the left edge itself when the tab all shows.
            <>
              <Show when={scrollMore.more()}>
                {more => (
                  <>
                    <MoreMarker text={more()} />
                    <KeyHintSeparator />
                  </>
                )}
              </Show>
              <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                {`codepulse v${packageJson.version}`}
              </text>
            </>
          }
        >
          <KeyHintList
            hints={[
              { key: "←/→", desc: " switch tab" },
              { key: "↑/↓ page up/down", desc: " scroll" },
            ]}
          />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
