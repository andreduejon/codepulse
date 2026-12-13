import type { ScrollBoxRenderable } from "@opentui/core";
import type { Accessor, ComponentProps } from "solid-js";
import type { DashboardEvent } from "../../../core/dashboard/events";
import { tallDialogHeight } from "../../constants";
import { useProviderSet } from "../../context/ports";
import { useAppState } from "../../context/state";
import { MORE_WIDTH, useScrollMore } from "../../hooks/use-scroll-more";
import { useT } from "../../hooks/use-t";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { fitHints, type RankedHint } from "../../utils/fit-hints";
import { DashboardDetail } from "../dashboard-detail";
import { KeyHintList } from "../key-hint";
import MoreMarker from "../more-marker";
import { DialogFooter, DialogOverlay, DialogTitleBar } from "./dialog-chrome";

/**
 * The selected dashboard event's details as a dialog, where the terminal is too narrow for the side panel: the same
 * frame as the graph's compact details.
 */
export function DashboardEventDialog(
  props: Readonly<{
    event: Accessor<DashboardEvent | null>;
    appName: (path: string) => string;
    onClose: () => void;
    onShowInGraph: () => void;
    onOpen: () => void;
    /** Whether `o` opens something: the event's page, or the tab row's own. */
    canOpen?: () => boolean;
    scrollboxRef?: (element: ScrollBoxRenderable) => void;
    /** The event's provider tab, as in the side panel: then Enter acts on its rows, `s` shows it in the graph. */
    tabProps?: Partial<ComponentProps<typeof DashboardDetail>>;
  }>,
) {
  const providers = useProviderSet();
  const { state } = useAppState();
  const dimensions = useTerminalDimensions();
  const t = useT();
  const dialogWidth = () => Math.min(72, dimensions().width - 8);
  // A short terminal (the basic layout) gives the dialog all but a row above and below, as the Details dialog.
  const dialogHeight = () => tallDialogHeight(dimensions().height, dimensions().height - 8);
  const scrollMore = useScrollMore();
  const hasTab = () => (props.tabProps?.tabs?.().length ?? 0) > 0;
  const showIn = () => providers.displayName(props.event()?.source ?? "git");
  /** The hints that fit beside the `↓  more` marker: the least needed go first. */
  const hints = () => {
    const canOpen = props.canOpen ? props.canOpen() : props.event()?.url;
    const list: (RankedHint & { disabled?: boolean; onClick?: () => void })[] = [
      hasTab()
        ? { key: "s", desc: ` show in ${showIn()}`, rank: 0, onClick: () => props.onShowInGraph() }
        : {
            key: "enter",
            desc: " show in graph",
            rank: 0,
            disabled: !props.event(),
            onClick: () => props.onShowInGraph(),
          },
      // The tab's row under the cursor, as the side panel's footer says it.
      ...(hasTab() && state.detailCursorAction()
        ? [{ key: "enter", desc: ` ${state.detailCursorAction()}`, rank: 1 }]
        : []),
      ...(canOpen ? [{ key: "o", desc: " open", rank: 1, onClick: () => props.onOpen() }] : []),
      // As the graph's compact details: switching tab is needed before ↑/↓, which every list has.
      ...((props.tabProps?.tabs?.().length ?? 0) > 1 ? [{ key: "←/→", desc: " switch tab", rank: 2 }] : []),
      { key: "↑/↓", desc: hasTab() ? " navigate" : " scroll", rank: 3 },
    ];
    return fitHints(list, dialogWidth() - 10 - MORE_WIDTH - 2);
  };

  return (
    <DialogOverlay>
      <box
        flexDirection="column"
        width={dialogWidth()}
        height={dialogHeight()}
        backgroundColor={t().background}
        paddingX={1}
        paddingY={1}
      >
        <DialogTitleBar title="Details" onClose={props.onClose} />
        {/* paddingX=4 matches other dialogs' inner content padding (outer box already has paddingX=1) */}
        <box flexDirection="column" flexGrow={1} paddingX={4}>
          <DashboardDetail
            event={props.event}
            appName={props.appName}
            scrollboxRef={box => {
              props.scrollboxRef?.(box);
              scrollMore.attach(box);
            }}
            onShowInGraph={props.onShowInGraph}
            {...props.tabProps}
            moreMarker={false}
          />
        </box>
        <DialogFooter left={<MoreMarker text={scrollMore.more()} />}>
          <KeyHintList hints={hints()} />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
