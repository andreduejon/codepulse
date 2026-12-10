import type { ScrollBoxRenderable } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { For } from "solid-js";
import { getDebugEvents } from "../../../core/debug-events";
import { BASIC_LAYOUT_HEIGHT, SHIFT_JUMP } from "../../constants";
import { useProviderModules } from "../../context/provider-modules";
import {
  formatDebugDuration,
  formatDebugMessage,
  formatDebugStatus,
  formatDebugTimestamp,
  isFailedDebugStatus,
} from "../../debug/format";
import { useScrollMore } from "../../hooks/use-scroll-more";
import { useT } from "../../hooks/use-t";
import { useModalKeys } from "../../keyboard/dispatcher";
import { debugSourceColor } from "../../providers/colors";
import MoreMarker from "../more-marker";
import { DialogOverlay, DialogTitleBar } from "./dialog-chrome";

export default function DebugDialog(props: Readonly<{ onClose: () => void; gitColor: string }>) {
  const modules = useProviderModules();
  const t = useT();
  const renderer = useRenderer();
  const dimensions = useTerminalDimensions();
  const events = () => getDebugEvents();
  // 90 wide where there is room, the terminal less its margins where there is not (80 columns).
  const dialogWidth = () => Math.min(90, dimensions().width - 4);
  // A short terminal (the basic layout) gives it all but a row above and below, as the Details dialog.
  const dialogHeight = () =>
    dimensions().height < BASIC_LAYOUT_HEIGHT
      ? dimensions().height - 2
      : Math.min(Math.floor(dimensions().height * 0.7), dimensions().height - 8);
  let scrollboxRef: ScrollBoxRenderable | undefined;
  const scrollMore = useScrollMore();

  const sourceColor = (source: ReturnType<typeof events>[number]["source"]) =>
    debugSourceColor(t(), source, props.gitColor, modules);

  /** Errors are red whatever their source (a GitHub request error as much as a Git one). */
  const messageColor = (event: ReturnType<typeof events>[number]) =>
    event.status === "error" || event.source === "error" ? t().error : t().foreground;

  useModalKeys(e => {
    if (e.eventType === "release") return;
    if (e.name === "q") {
      e.preventDefault();
      renderer.destroy();
    } else if (e.name === "escape") {
      e.preventDefault();
      props.onClose();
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
        <DialogTitleBar title="Debug" onClose={props.onClose} />
        <box width="100%" paddingX={4} flexShrink={0}>
          <box flexGrow={1} border={["top"]} borderStyle="single" borderColor={t().accent} />
        </box>
        <box flexDirection="row" width="100%" paddingX={4} flexShrink={0}>
          <text width={10} flexShrink={0} wrapMode="none" fg={t().accent}>
            <strong>Provider</strong>
          </text>
          <text width={10} flexShrink={0} wrapMode="none" fg={t().accent}>
            <strong>Status</strong>
          </text>
          <text width={10} flexShrink={0} wrapMode="none" fg={t().accent}>
            <strong>Duration</strong>
          </text>
          <text width={10} flexShrink={0} wrapMode="none" fg={t().accent}>
            <strong>Time</strong>
          </text>
          <text flexGrow={1} wrapMode="none" fg={t().accent}>
            <strong>Message</strong>
          </text>
        </box>
        <box width="100%" paddingX={4} flexShrink={0}>
          <box flexGrow={1} border={["top"]} borderStyle="single" borderColor={t().border} />
        </box>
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
            <For
              each={events()}
              fallback={
                <box paddingX={4}>
                  <text fg={t().foregroundMuted}>No debug events yet</text>
                </box>
              }
            >
              {event => (
                <box flexDirection="row" width="100%" paddingX={4} alignItems="flex-start">
                  <text width={10} flexShrink={0} wrapMode="none" fg={sourceColor(event.source)}>
                    {event.source}
                  </text>
                  <text
                    width={10}
                    flexShrink={0}
                    wrapMode="none"
                    fg={isFailedDebugStatus(event) ? t().error : t().foregroundMuted}
                  >
                    {formatDebugStatus(event.status)}
                  </text>
                  <text width={10} flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                    {formatDebugDuration(event.durationMs)}
                  </text>
                  <text width={10} flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                    {formatDebugTimestamp(event.timestamp)}
                  </text>
                  <text flexGrow={1} wrapMode="word" fg={messageColor(event)}>
                    {formatDebugMessage(event)}
                  </text>
                </box>
              )}
            </For>
          </box>
        </scrollbox>
        <box height={1} flexShrink={0} />
        {/* Always there, so the list doesn't grow a line when it all shows. */}
        <box flexDirection="row" paddingX={4} flexShrink={0}>
          <MoreMarker text={scrollMore.more()} />
        </box>
      </box>
    </DialogOverlay>
  );
}
