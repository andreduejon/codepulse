/**
 * DetailDialog — wraps DetailPanel in a full-height overlay for compact mode.
 *
 * Shown when the terminal is too narrow for the normal two-column layout and
 * the user has focused the detail panel (e.g. via Enter or →).
 */

import { Show } from "solid-js";
import { tallDialogHeight } from "../../constants";
import { useAppState } from "../../context/state";
import { MORE_WIDTH, useScrollMore } from "../../hooks/use-scroll-more";
import { useT } from "../../hooks/use-t";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { fitHints, type RankedHint } from "../../utils/fit-hints";
import DetailPanel, { type DetailPanelProps } from "../detail-panel";
import { KeyHintList } from "../key-hint";
import MessageBox, { type UIMessage } from "../message-box";
import MoreMarker from "../more-marker";
import { DialogFooter, DialogOverlay, DialogTitleBar } from "./dialog-chrome";

export function DetailDialog(
  props: Readonly<
    DetailPanelProps & {
      onClose: () => void;
      /** False while a dialog opened from it shows: it stays mounted underneath, hidden, and keeps its state. */
      visible?: boolean;
      /** The banner over the graph is hidden behind this overlay, so its message (why a provider cannot work) shows here. */
      message?: UIMessage | null;
      onDismissMessage?: () => void;
    }
  >,
) {
  const dimensions = useTerminalDimensions();
  const t = useT();
  const { state } = useAppState();
  const dialogWidth = () => Math.min(72, dimensions().width - 8);
  // A short terminal (the basic layout) gives the dialog all but a row above and below: its title, tabs, legend and
  // hints take 11 rows, and the rows between them are what it is for.
  const dialogHeight = () => tallDialogHeight(dimensions().height, dimensions().height - 8);
  const scrollMore = useScrollMore();

  // Dynamic enter verb based on what the cursored item does
  const enterVerb = () => state.detailCursorAction() ?? "select";
  /**
   * The hints that fit beside the `↓  more` marker (its width is kept, empty or not): the least needed go first, so
   * none runs into the marker or past the card.
   */
  const hints = () => {
    const shortcut = state.detailCursorShortcut();
    const list: (RankedHint & { disabled?: boolean; onClick?: () => void })[] = [
      {
        key: "enter",
        desc: ` ${enterVerb()}`,
        rank: 0,
        // The cursor's action, not navRef's row count: navRef is not reactive, and the rows register after the dialog
        // mounts, so a count read here would stay 0 on the first open in the compact layout.
        disabled: state.detailCursorAction() === null,
        onClick: () => props.navRef.activateCurrentItem?.(),
      },
      ...(shortcut ? [{ key: shortcut.key, desc: ` ${shortcut.desc}`, rank: 1 }] : []),
      { key: "←/→", desc: " switch tab", rank: 2 },
      { key: "↑/↓", desc: " navigate", rank: 3 },
    ];
    return fitHints(list, dialogWidth() - 10 - MORE_WIDTH - 2);
  };

  return (
    <DialogOverlay visible={props.visible}>
      <box
        flexDirection="column"
        width={dialogWidth()}
        height={dialogHeight()}
        backgroundColor={t().background}
        paddingX={1}
        paddingY={1}
      >
        <DialogTitleBar title="Details" onClose={props.onClose} />
        <Show when={props.message}>
          {message => (
            // 1+4 from the dialog's border, as the title and the content.
            <box flexDirection="column" width="100%" flexShrink={0} paddingX={4}>
              <MessageBox
                kind={message().kind}
                source={message().source}
                title={message().title}
                message={message().message}
                detail={message().detail}
                variant="dialog"
                onDismiss={props.onDismissMessage}
                mouseEnabled
              />
              <box height={1} flexShrink={0} />
            </box>
          )}
        </Show>
        {/* paddingX=4 matches other dialogs' inner content padding (outer box already has paddingX=1) */}
        <box flexDirection="column" flexGrow={1} paddingX={4}>
          <DetailPanel
            {...props}
            scrollboxRef={box => {
              props.scrollboxRef?.(box);
              scrollMore.attach(box);
            }}
            mouseEnabled
            moreMarker={false}
            contentWidth={dialogWidth() - 10}
          />
        </box>
        <DialogFooter left={<MoreMarker text={scrollMore.more()} />}>
          <KeyHintList hints={hints()} />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
