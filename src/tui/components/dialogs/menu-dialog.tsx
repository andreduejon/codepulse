import {
  type BoxRenderable,
  MouseButton,
  type MouseEvent,
  type Renderable,
  type ScrollBoxRenderable,
} from "@opentui/core";
import { batch, createEffect, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import type { DashboardSettings } from "../../../core/dashboard-settings";
import type { ProviderView } from "../../../core/provider-model";
import { scrollDeltaFor } from "../../../core/scroll-window";
import type { ConfigInfo } from "../../../core/settings/config";
import { SHIFT_JUMP } from "../../constants";
import { useAppState } from "../../context/state";
import { useTheme } from "../../context/theme";
import { COPYABLE_VISIBLE_WIDTH, type MenuTab, type SettingItem } from "../../hooks/menu-items-types";
import { useBannerScroll } from "../../hooks/use-banner-scroll";
import { useClipboard } from "../../hooks/use-clipboard";
import { useMenuItems } from "../../hooks/use-menu-items";
import { useQuit } from "../../hooks/use-quit";
import { useScrollMore } from "../../hooks/use-scroll-more";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { useModalKeys } from "../../keyboard/dispatcher";
import type { RepoSettings } from "../../types/repo-settings";
import { onClick } from "../../utils/click";
import {
  scheduleScrollAfterLayout,
  scrollElementIntoView,
  scrollIndexedItemIntoView,
  useScrollSchedule,
} from "../../utils/scroll";
import { scrolledCells } from "../../utils/terminal-text";
import type { ListState } from "../dropdown-list";
import { useHoverTip } from "../hover-tip";
import { type KeyHintItem, KeyHintList } from "../key-hint";
import MoreMarker from "../more-marker";
import { DialogFooter, DialogOverlay, DialogTabs, DialogTitleBar, listDialogHeight, NOT_SAVED } from "./dialog-chrome";
import { type MenuKeyAction, routeMenuKey } from "./menu-keymap";
import { MENU_WIDTH, MenuRow, type MenuRowsView } from "./menu-rows";
import { middleTruncate } from "./title-utils";

interface MenuDialogProps {
  onClose: () => void;
  onReload: () => void;
  onFetch: () => void;
  onPull?: () => void;
  onOpenDialog?: (dialogId: "theme") => void;
  /** View graph from a specific branch's perspective. null clears the filter. */
  onViewBranch: (branch: string | null) => void;
  /** Config file info from startup, used by the Configuration section. */
  configInfo?: ConfigInfo;
  /** Open the project selector to switch repos. */
  onSwitchRepo?: () => void;
  onOpenCache?: () => void;
  onGuidedSetup?: () => void;
  /** Each provider's settings: its rows in the Providers tab read and change them. */
  providerSettings?: RepoSettings;
  dashboardConfig?: DashboardSettings;
  onDashboardConfigChange?: (cfg: DashboardSettings) => void;
  startView?: ProviderView;
  onStartViewChange?: (view: ProviderView) => void;
  autoFastForward?: boolean;
  onAutoFastForwardChange?: (enabled: boolean) => void;
  tallCommitBlocks?: boolean;
  onTallCommitBlocksChange?: (enabled: boolean) => void;
  tooltips?: boolean;
  onTooltipsChange?: (enabled: boolean) => void;
  tooltipDelay?: number;
  onTooltipDelayChange?: (ms: number) => void;
  onRepoDisplayConfigChange?: (cfg: { group?: string; appName?: string }) => void;
}

const MENU_TABS: readonly { id: MenuTab; label: string }[] = [
  { id: "repository", label: "Repository" },
  { id: "branch", label: "Branches" },
  { id: "providers", label: "Providers" },
  { id: "prompts", label: "Prompts" },
];
/** The footer's word for a New row's draft that its list has already, as the guided setup's banner says it. */
const ALREADY_LISTED = "Already listed";

export default function MenuDialog(props: Readonly<MenuDialogProps>) {
  const quit = useQuit();
  const { theme, themeName, setTheme, themes } = useTheme();
  const t = () => theme();
  const dimensions = useTerminalDimensions();
  const dialogWidth = MENU_WIDTH;
  const dialogHeight = () => listDialogHeight(dimensions());

  // ── Tab state ─────────────────────────────────────────────────────
  const { state: appState, actions: appActions } = useAppState();
  const [activeTab, setActiveTab] = createSignal<MenuTab>(appState.menuTab());
  const [hoveredItem, setHoveredItem] = createSignal<SettingItem | null>(null);
  createEffect(() => appActions.setMenuTab(activeTab()));

  // ── Clipboard feedback ────────────────────────────────────────────
  const { copiedId: copiedLabel, copyToClipboard } = useClipboard();
  // ── Menu items hook ───────────────────────────────────────────────
  const {
    activeItems,
    selectedItemIndex,
    branchTrackWidths,
    bannerOverflow,
    moveCursor,
    selectItem,
    activateItem,
    valueDisplay,
    footerVerb,
    notSaved,
  } = useMenuItems({
    activeTab,
    themeName,
    themes,
    setTheme,
    copyToClipboard,
    onFetch: () => props.onFetch(),
    onPull: props.onPull ? () => props.onPull?.() : undefined,
    onReload: () => props.onReload(),
    onOpenDialog: props.onOpenDialog,
    onViewBranch: branch => props.onViewBranch(branch),
    onClose: () => props.onClose(),
    configInfo: props.configInfo,
    onSwitchRepo: props.onSwitchRepo,
    onOpenCache: props.onOpenCache,
    onGuidedSetup: props.onGuidedSetup,
    providerSettings: () => props.providerSettings,
    dashboardConfig: () => props.dashboardConfig,
    onDashboardConfigChange: props.onDashboardConfigChange,
    startView: () => props.startView,
    onStartViewChange: props.onStartViewChange,
    autoFastForward: () => props.autoFastForward,
    onAutoFastForwardChange: props.onAutoFastForwardChange,
    tallCommitBlocks: () => props.tallCommitBlocks,
    onTallCommitBlocksChange: props.onTallCommitBlocksChange,
    tooltips: () => props.tooltips,
    onTooltipsChange: props.onTooltipsChange,
    tooltipDelay: () => props.tooltipDelay,
    onTooltipDelayChange: props.onTooltipDelayChange,
    onRepoDisplayConfigChange: props.onRepoDisplayConfigChange,
  });

  /** Usable width for copyable text: dialog=70 - 2(paddingX=1) - 8(paddingX=4) = 60 */
  const bannerOffset = useBannerScroll(bannerOverflow, { key: selectedItemIndex });
  /** Returns the visible slice of a copyable value, applying banner offset when selected. */
  const copyableBannerText = (text: string, isSelected: boolean, width = COPYABLE_VISIBLE_WIDTH): string => {
    if (text.length <= width) return text;
    // Cut in the middle with the app's one `…` (OpenTUI's own cut writes `...`): a path keeps its start and its end.
    if (!isSelected) return middleTruncate(text, width);
    return scrolledCells(text, bannerOffset(), width);
  };

  const forgetSelected = (): boolean => {
    const idx = selectedItemIndex();
    const item = idx == null ? undefined : activeItems()[idx];
    if (item?.kind !== "copyable" || !item.onForget) return false;
    item.onForget();
    moveCursor(0);
    return true;
  };
  /** Run the action row that shows `key` in its hotkey column (`f` Fetch remote), when the tab has one. */
  const runHotkey = (key: string) => {
    const item = activeItems().find(entry => entry.kind === "action" && entry.hotkey === key);
    if (item?.kind === "action" && !item.disabled?.()) item.run();
  };

  // ── Token edit mode (native OpenTUI input only while explicitly editing) ──
  const [editingIdx, setEditingIdx] = createSignal<number | null>(null);
  /** The edited field's list: the footer says what ↓, Enter and Esc do with it. */
  const [fieldList, setFieldList] = createSignal<ListState | null>(null);
  const [typedAdded, setTypedAdded] = createSignal(false);
  const [editDraft, setEditDraft] = createSignal("");
  const [autoEditSuppressedIdx, setAutoEditSuppressedIdx] = createSignal<number | null>(null);
  const [pendingSelectionLabel, setPendingSelectionLabel] = createSignal<string | null>(null);

  const hoverTip = useHoverTip();
  const startEdit = () => {
    const idx = selectedItemIndex();
    const item = idx == null ? undefined : activeItems()[idx];
    if (idx == null || (item?.kind !== "editable" && item?.kind !== "select")) return;
    setAutoEditSuppressedIdx(null);
    // The row's tooltip would cover the list or the editor opening under it.
    hoverTip(null, null);
    // The draft first: a field of several lines takes it as it opens.
    setEditDraft(item.get());
    setEditingIdx(idx);
  };

  /** A value taken from a list (Menu → Prompts' Copy): it is set, and the list closes. */
  const submitSelect = (value: string) => {
    const idx = editingIdx();
    const item = idx == null ? undefined : activeItems()[idx];
    batch(() => {
      setEditingIdx(null);
      setEditDraft("");
      if (item?.kind === "select" && item.options.includes(value)) item.set(value);
    });
  };

  const saveEdit = (): boolean => {
    const idx = editingIdx();
    if (idx == null) return true;
    const item = activeItems()[idx];
    const draft = editDraft();
    if (item?.kind === "select") {
      cancelEdit();
      return true;
    }
    if (item?.kind === "editable" && item.isDraftValid && !item.isDraftValid(draft)) {
      // A list's empty New field holds nothing to add: leaving it is no refusal.
      if (!item.staySelectedOnSave || draft.trim()) return false;
      cancelEdit();
      return true;
    }
    batch(() => {
      setEditingIdx(null);
      setEditDraft("");
      if (item?.kind === "editable") {
        item.set(draft);
        if (item.staySelectedOnSave) setPendingSelectionLabel(item.label);
      }
    });
    return true;
  };

  const cancelEdit = () => {
    const idx = editingIdx();
    const item = idx == null ? undefined : activeItems()[idx];
    if (item?.kind === "editable" && item.fullWidth) setAutoEditSuppressedIdx(idx);
    setEditingIdx(null);
    setEditDraft("");
  };

  const close = () => (editingIdx() == null ? props.onClose() : cancelEdit());

  /** The field edited, when it is a value on one line (not a prompt's lines, nor a list to choose from). */
  const editedField = () => {
    const idx = editingIdx();
    const item = idx == null ? undefined : activeItems()[idx];
    return item?.kind === "editable" && !item.multiline ? { item, idx: idx as number } : undefined;
  };
  /** The draft is an entry its list has already (New job's address or path listed): it is no draft to save. */
  const draftListed = () => {
    const edited = editedField();
    // ↓ chose a value in the list: Enter takes that one, not what was typed.
    if (fieldList() === "chosen" || !edited?.item.isDraftValid || edited.item.isDraftValid(editDraft())) return false;
    if (typedAdded()) return true;
    const entry = (value: string) => value.trim().replace(/\/+$/, "");
    const draft = entry(editDraft());
    const after = activeItems().slice(edited.idx + 1);
    const stop = after.findIndex(row => row.kind !== "copyable" || !row.onForget);
    const entries = stop < 0 ? after : after.slice(0, stop);
    return !!draft && entries.some(row => row.kind === "copyable" && entry(row.get()) === draft);
  };

  /** A row clicked: the field edited is saved, the row selected, and it opens (an edit) or does what it does. */
  const activateRow = (item: SettingItem, idx: number) =>
    batch(() => {
      // Saving a provider draft can rebuild/insert rows before the clicked target.
      const matches = (candidate: SettingItem) =>
        candidate.kind === item.kind &&
        (candidate.kind === "branch" && item.kind === "branch"
          ? candidate.name === item.name
          : "label" in candidate && "label" in item && candidate.label === item.label);
      const occurrence = activeItems().slice(0, idx).filter(matches).length;
      if (!saveEdit()) return;
      setPendingSelectionLabel(null);
      const target = activeItems()
        .map((candidate, index) => (matches(candidate) ? index : -1))
        .filter(index => index >= 0)[occurrence];
      if (!selectItem(target)) return;
      if (item.kind === "editable" || item.kind === "select") startEdit();
      else activateItem();
    });

  const rowMouse = (item: SettingItem, idx: () => number) => {
    // As the mouse is let go, and not after a drag over the row: that copies its text.
    const click = onClick(
      up => {
        up.stopPropagation();
        // A list open on its row closes, as the click that opened it would close a menu.
        if (item.kind === "select" && editingIdx() === idx()) cancelEdit();
        else activateRow(item, idx());
      },
      { stop: true },
    );
    return {
      onMouseOver: () => setHoveredItem(item),
      onMouseOut: () => setHoveredItem(null),
      onMouseDown: (event: MouseEvent) => {
        // Let the native input position its caret without restarting the draft.
        if (event.button === MouseButton.LEFT && editingIdx() === idx() && item.kind !== "select") {
          event.stopPropagation();
          return;
        }
        click.onMouseDown(event);
      },
      onMouseDrag: click.onMouseDrag,
      onMouseUp: click.onMouseUp,
    };
  };

  createEffect(() => {
    const targetLabel = pendingSelectionLabel();
    if (!targetLabel) return;
    const idx = activeItems().findIndex(item => item.kind === "editable" && item.label === targetLabel);
    if (idx < 0) return;
    setPendingSelectionLabel(null);
    selectItem(idx);
  });

  createEffect(() => {
    const idx = selectedItemIndex();
    if (idx == null) return;
    if (autoEditSuppressedIdx() != null && autoEditSuppressedIdx() !== idx) setAutoEditSuppressedIdx(null);
    if (editingIdx() != null || autoEditSuppressedIdx() === idx) return;
    const item = activeItems()[idx];
    if (item?.kind !== "editable" || !item.fullWidth) return;
    setEditingIdx(idx);
    setEditDraft(item.get());
  });

  const moveTab = (delta: -1 | 1) => {
    const next = MENU_TABS[MENU_TABS.findIndex(tab => tab.id === activeTab()) + delta];
    if (next) setActiveTab(next.id);
  };

  const runMenuAction = (action: MenuKeyAction, shift?: boolean) => {
    switch (action) {
      case "close":
        props.onClose();
        break;
      case "move-down":
      case "move-up":
        if (editingIdx() != null) saveEdit();
        moveCursor((action === "move-down" ? 1 : -1) * (shift ? SHIFT_JUMP : 1));
        break;
      case "activate":
        activateItem();
        break;
      case "forget":
        // `f` forgets a removable row; anywhere else it is the Fetch remote hotkey the menu shows.
        if (!forgetSelected()) runHotkey("f");
        break;
      case "pull":
        runHotkey("ctrl+f");
        break;
      case "start-edit":
        startEdit();
        break;
      case "save-edit":
        saveEdit();
        break;
      case "cancel-edit":
        cancelEdit();
        break;
      case "prev-tab":
        moveTab(-1);
        break;
      case "next-tab":
        moveTab(1);
        break;
    }
  };

  useModalKeys(
    e => {
      if (e.eventType === "release") return;
      const idx = selectedItemIndex();
      const selected = idx == null ? undefined : activeItems()[idx];
      if (editingIdx() != null && selected?.kind === "editable" && selected.fullWidth) {
        if (e.name === "escape" || e.name === "up" || e.name === "down") {
          e.preventDefault();
          e.stopPropagation();
          if (e.name === "escape") cancelEdit();
          else {
            saveEdit();
            moveCursor(e.name === "up" ? -1 : 1);
          }
          return;
        }
      }
      // Quit, unless a field is being edited: there `q` is typed like any other letter.
      if (e.name === "q" && editingIdx() == null) {
        e.preventDefault();
        e.stopPropagation();
        quit();
        return;
      }
      // Nothing selected (a tab without rows to select) still has Esc, the tabs and the arrows.
      const decision = routeMenuKey({
        mode: editingIdx() == null ? "normal" : "token-edit",
        keyName: e.name,
        shift: e.shift,
        ctrl: e.ctrl,
        meta: e.meta,
        option: e.option,
        selectedKind:
          selected?.kind === "editable" || selected?.kind === "select" ? "editable" : selected ? "other" : null,
        multiline: selected?.kind === "editable" && !!selected.multiline,
      });
      if (decision.consume) {
        e.preventDefault();
        e.stopPropagation();
        runMenuAction(decision.action, e.shift);
      }
    },
    { modifiedKeys: ["ctrl+f"] },
  );

  // ── Scrollbox ref and auto-scroll into view ──────────────────────
  let scrollboxRef: ScrollBoxRenderable | undefined;
  let dialogRef: BoxRenderable | undefined;
  const scrollMore = useScrollMore();
  const itemRefs = new WeakMap<SettingItem, Renderable>();
  const selectedRef = () => {
    const idx = selectedItemIndex();
    const item = idx == null ? undefined : activeItems()[idx];
    return item ? itemRefs.get(item) : undefined;
  };
  /** The selected row's scroll once laid out: a tab that just opened has its rows' places only then. */
  const selectedSchedule = useScrollSchedule();
  const showSelected = () =>
    scheduleScrollAfterLayout(selectedSchedule, () => {
      const now = untrack(selectedRef);
      return !scrollboxRef || !now || scrollElementIntoView(scrollboxRef, now, 0);
    });
  // Only as the cursor or the tab moves: rows built again in the background (the requirements coming in, a setting
  // changed) leave the list where the wheel put it.
  let scrolledTo = "";
  createEffect(() => {
    const ref = selectedRef();
    const where = `${activeTab()} ${selectedItemIndex()}`;
    if (!scrollboxRef || !ref || where === scrolledTo) return;
    scrolledTo = where;
    scrollIndexedItemIntoView(scrollboxRef, [ref], 0);
    showSelected();
  });

  /** Rows a field of several lines asks to see (its cursor's, and its counter at its end), once laid out. */
  const rowsSchedule = useScrollSchedule();
  /** The rows last asked for: a resize moves them, and the Menu looks for them again. */
  let lastRows: (() => { top: number; height: number } | null) | null = null;
  const showRows = (rows: () => { top: number; height: number } | null) => {
    lastRows = rows;
    scheduleScrollAfterLayout(rowsSchedule, () => {
      const at = rows();
      if (!scrollboxRef || !at) return true;
      const view = scrollboxRef.viewport;
      const delta = scrollDeltaFor(at.top, at.height, view.screenY, view.height, 0);
      if (delta !== 0) scrollboxRef.scrollBy({ x: 0, y: delta });
      return true;
    });
  };
  /**
   * The Menu resized while a row is edited: a prompt's cursor and counter stay in view, a value on one line its row
   * (Tab would save it unseen, and the wheel doesn't move the rows while it is edited). With nothing edited, the
   * selected row stays in view (f would remove a job unseen). Told once laid out, not on the screen's new size: a slow
   * machine draws later than a timer looks, at the rows' old places.
   */
  const rowsResized = () => {
    if (editedField())
      scheduleScrollAfterLayout(selectedSchedule, () => {
        const edited = editedField();
        const row = edited && itemRefs.get(edited.item);
        return !scrollboxRef || !row || scrollElementIntoView(scrollboxRef, row, 0);
      });
    else if (lastRows && editingIdx() != null) showRows(lastRows);
    else if (editingIdx() == null) showSelected();
  };
  onCleanup(() => scrollboxRef?.viewport.off("resize", rowsResized));

  // ── Rows ──────────────────────────────────────────────────────────
  const rowsView: MenuRowsView = {
    t,
    selectedIndex: selectedItemIndex,
    hoveredItem,
    rowMouse,
    itemRef: item => el => {
      itemRefs.set(item, el);
    },
    copiedLabel,
    copyableText: copyableBannerText,
    branchTrackWidths,
    valueDisplay,
    editingIdx,
    editDraft,
    setEditDraft,
    submitSelect,
    submitEdit: value => {
      setEditDraft(value);
      saveEdit();
    },
    cancelEdit,
    showRows,
    listBottom: () => (scrollboxRef ? scrollboxRef.screenY + scrollboxRef.height : undefined),
    // Its title and tabs too: a small screen's list covers them before it cuts its values (or its server's line).
    listTop: () => (dialogRef ? dialogRef.screenY + 1 : undefined),
    // None while a row is edited: it would cover the field's list or editor.
    hoverTip: (target, text, note) =>
      hoverTip(target, target && text && editingIdx() == null ? { text, hint: note } : null),
    setFieldList,
    setTypedAdded,
  };

  const footerHints = (): KeyHintItem[] => {
    const editing = editingIdx();
    if (editing != null && activeItems()[editing]?.kind === "select")
      return [
        { key: "↑/↓", desc: " navigate" },
        { key: "enter", desc: " choose" },
        { key: "esc", desc: " cancel", onClick: cancelEdit },
      ];
    const edited = editing == null ? undefined : activeItems()[editing];
    if (edited?.kind === "editable" && edited.multiline)
      return [
        { key: "enter", desc: " save", onClick: saveEdit },
        { key: "ctrl+j", desc: " new line" },
        { key: "esc", desc: " cancel", onClick: cancelEdit },
      ];
    // A field with a list: as the guided setup's, open ↑/↓ choose in it and Esc closes it, closed ↓ opens it. Open
    // with none chosen (nothing matches), Enter saves what was typed: an entry listed already, nothing.
    const list = fieldList();
    const save: KeyHintItem[] = draftListed() ? [] : [{ key: "enter", desc: " save", onClick: saveEdit }];
    if (editing != null && (list === "chosen" || list === "open" || list === "empty"))
      return [
        ...(list === "chosen" ? [{ key: "enter", desc: " choose" }] : save),
        ...(list === "empty" ? [] : [{ key: "↑/↓", desc: " navigate" }]),
        { key: "esc", desc: " close list" },
      ];
    if (editing != null)
      return [
        ...save,
        ...(fieldList() === "closed" ? [{ key: "↓", desc: " open list" }] : []),
        { key: "esc", desc: " cancel", onClick: cancelEdit },
      ];
    const idx = selectedItemIndex();
    const item = idx == null ? undefined : activeItems()[idx];
    return [
      {
        key: "enter",
        desc: ` ${footerVerb()}`,
        onClick: () => {
          const i = selectedItemIndex();
          const kind = i == null ? undefined : activeItems()[i]?.kind;
          if (i != null) runMenuAction(kind === "editable" || kind === "select" ? "start-edit" : "activate");
        },
      },
      ...(item?.kind === "copyable" && item.onForget ? [{ key: "f", desc: " remove", onClick: forgetSelected }] : []),
      { key: "←/→", desc: " switch tab" },
      { key: "↑/↓", desc: " navigate" },
    ];
  };

  return (
    <DialogOverlay>
      <box
        ref={box => {
          dialogRef = box;
        }}
        width={dialogWidth}
        height={dialogHeight()}
        backgroundColor={t().background}
        flexDirection="column"
        paddingX={1}
        paddingY={1}
      >
        <DialogTitleBar title="Menu" onClose={close} />
        <DialogTabs
          tabs={MENU_TABS}
          active={activeTab()}
          dialogWidth={dialogWidth}
          onSelect={tab => {
            if (activeTab() === tab) return;
            batch(() => {
              if (!saveEdit()) return;
              setPendingSelectionLabel(null);
              setHoveredItem(null);
              setActiveTab(tab);
            });
          }}
        />
        {/* Items list */}
        <scrollbox
          ref={box => {
            scrollboxRef = box;
            scrollMore.attach(box);
            box.viewport.on("resize", rowsResized);
          }}
          flexGrow={1}
          flexShrink={1}
          minHeight={0}
          scrollY
          scrollX={false}
          verticalScrollbarOptions={{ visible: false }}
          // The wheel over the Menu moves its rows: an open list would stay behind, away from its row. It closes.
          onMouseScroll={() => {
            // The cursor's row still waiting to be shown (the tab just opened) would take the wheel's turn back.
            if (selectedSchedule.scrollTimer) clearTimeout(selectedSchedule.scrollTimer);
            const editing = editingIdx();
            if (editing != null && activeItems()[editing]?.kind === "select") cancelEdit();
          }}
        >
          <box
            flexDirection="column"
            // A value edited on one line keeps its place: scrolled away, it would be typed in out of sight.
            onMouseScroll={(event: MouseEvent) => editedField() && event.stopPropagation()}
          >
            <For each={activeItems()}>
              {(item, itemIndex) => <MenuRow view={rowsView} item={item} index={itemIndex} />}
            </For>
          </box>
        </scrollbox>
        {/* Context-aware footer */}
        <DialogFooter
          left={
            <Show when={draftListed() || notSaved()} fallback={<MoreMarker text={scrollMore.more()} />}>
              <text wrapMode="none" fg={t().error}>
                {draftListed() ? ALREADY_LISTED : NOT_SAVED}
              </text>
            </Show>
          }
        >
          <KeyHintList hints={footerHints()} />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
