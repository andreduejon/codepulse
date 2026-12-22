import type { BoxRenderable, MouseEvent, Renderable, ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import packageJson from "../../../../package.json";
import type { Suggestion } from "../../../core/settings/suggestions";
import { BASIC_LAYOUT_HEIGHT, isBasicLayout } from "../../constants";
import { useClipboard } from "../../hooks/use-clipboard";
import { useFieldList } from "../../hooks/use-lookup";
import { useQuit } from "../../hooks/use-quit";
import { moreLabel } from "../../hooks/use-scroll-more";
import { useT } from "../../hooks/use-t";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { useModalKeys } from "../../keyboard/dispatcher";
import {
  scheduleScrollAfterLayout,
  scheduleScrollIntoView,
  scrollElementIntoView,
  useScrollSchedule,
} from "../../utils/scroll";
import { type ListState, typedAdded } from "../dropdown-list";
import { KeyHint, KeyHintSeparator } from "../key-hint";
import { LOGO_WIDTH } from "../logo-art";
import LogoBanner from "../logo-banner";
import MessageBox from "../message-box";
import MoreMarker from "../more-marker";
import { bannerLineCount, setupBanner } from "./banner";
import { footerLines, setupFooter } from "./footer";
import {
  FIXED_STEPS,
  FOOTER_LINES,
  type GuidedSetupProps,
  isFixed,
  LOGO_MIN_HEIGHT,
  MIN_STEP_HEIGHT,
  nextOption,
  type SelectableRow,
  type SetupRow,
  STEP_HEIGHT,
  type StepInfo,
} from "./model";
import { type SetupRowContext, SetupRowView } from "./setup-row";
import { StepBand } from "./step-band";
import {
  dashboardRows,
  generalRows,
  preferenceRows,
  providerRows,
  setupSteps,
  stepListHeight,
  summaryHeight,
  themeRows,
  welcomeRows,
} from "./step-rows";
import { SetupSummary } from "./summary";
import { useSetupDraft } from "./use-setup-draft";

type TextRow = Extract<SelectableRow, { kind: "text" }>;

/**
 * A guided setup of the repository, a step at a time as the Menu's tabs: Repository (its remote and folder, and its
 * labels), Theme, Providers (which are on), a step for each provider on (signing in, its server, its lists),
 * Preferences, then Save, which lists what it writes. Nothing is written before Save, and nothing is fetched or run
 * but a list read from a server as it opens (its token command too). Esc goes back to the app without writing anything.
 * It opens by itself on a repository codepulse has no settings for, and again from Menu → Repository → Guided setup or
 * `:setup`. Drawn as the project list and the cache screen are, its rows as the Menu's: Enter edits a value (with a ▾
 * list of what other repositories use), picks a theme, cycles a value or flips a switch. The banner above the card
 * explains the row with the keyboard.
 */
export default function GuidedSetup(props: Readonly<GuidedSetupProps>) {
  const t = useT();
  const dimensions = useTerminalDimensions();
  /** The steps' height: STEP_HEIGHT from 30 rows, less below, so the card fits the terminal. */
  const stepHeight = () =>
    Math.max(MIN_STEP_HEIGHT, STEP_HEIGHT - Math.max(0, BASIC_LAYOUT_HEIGHT - dimensions().height));
  const quit = useQuit();
  const scrollSchedule = useScrollSchedule();
  const { copiedId: copiedLabel, copyToClipboard } = useClipboard();

  const [step, setStep] = createSignal<string>(FIXED_STEPS.welcome.id);
  const [cursor, setCursor] = createSignal(0);
  const [editing, setEditing] = createSignal(false);
  /** The edited field's list: open, ↑/↓ choose in it and Esc closes it, the footer says. */
  const [list, setList] = createSignal<ListState>("none");
  const listOpen = () => list() === "chosen" || list() === "open" || list() === "empty";
  /** The value chosen in an open list: the banner says what it is instead of the field. */
  const [chosen, setChosen] = createSignal<Suggestion | null>(null);
  /** What the field being edited holds now: taken when it is left for another row or step, as the Menu's. */
  const [typed, setTyped] = createSignal("");
  /** A list's field (New job) added an entry since it opened: Esc ends it, done, not cancelling. */
  const [added, setAdded] = createSignal(false);
  /** Enter refused what the field holds: the banner says so until it changes. */
  const [refused, setRefused] = createSignal(false);
  /** Save couldn't write the settings: the Summary says so until Enter tries again. */
  const [saveFailed, setSaveFailed] = createSignal(false);
  /** Esc or q pressed once with changes made: the banner asks for it again, any other key forgets it. */
  const [leaving, setLeaving] = createSignal<"escape" | "q" | null>(null);
  /** The row under the mouse, lit as the selected one. */
  const [hovered, setHovered] = createSignal<SetupRow | null>(null);
  const draft = useSetupDraft(props);
  const { preferences, changes, needs } = draft;

  const welcome = welcomeRows(props, draft);
  const general = generalRows(props, draft);
  const themes = themeRows(props.themes);
  const preferenceList = createMemo(() => preferenceRows(draft));
  const allSteps = setupSteps(props.providers);
  const current = (): StepInfo => allSteps.find(info => info.id === step()) ?? FIXED_STEPS.welcome;

  const rows = createMemo((): SetupRow[] => {
    const info = current();
    if (info.provider) return providerRows(info.provider, draft);
    switch (info.id) {
      case FIXED_STEPS.welcome.id:
        return welcome;
      case FIXED_STEPS.general.id:
        return general;
      case FIXED_STEPS.theme.id:
        return themes;
      case FIXED_STEPS.dashboard.id:
        return dashboardRows(draft);
      case FIXED_STEPS.preferences.id:
        return preferenceList();
      default:
        return [];
    }
  });
  const selectable = () => rows().filter((r): r is SelectableRow => r.kind !== "header" && r.kind !== "note");
  const selected = () => {
    const all = selectable();
    return all[Math.min(cursor(), all.length - 1)];
  };
  /** The text field being edited. */
  const editedText = () => {
    const row = editing() ? selected() : undefined;
    return row?.kind === "text" ? row : undefined;
  };
  /**
   * What the field being edited offers its list, read by the list and the footer alike, not again at each key typed:
   * its server's first, and the list's line while it is asked.
   */
  const looked = useFieldList({
    lookup: () => editedText()?.lookup?.(),
    shared: () => editedText()?.suggestions() ?? [],
    accepts: () => editedText()?.accepts,
    adds: () => editedText()?.adds === true,
    listOpen,
  });
  const offered = looked.offered;

  /** The steps the changes are under, each counted once: a line of its own above its changes. */
  const changeSections = () => new Set(changes().map(c => c.section)).size;

  let stepList: ScrollBoxRenderable | undefined;
  /** How far the list is scrolled: told at once as it scrolls. */
  const [scrolled, setScrolled] = createSignal(0);
  const attachStepList = (box: ScrollBoxRenderable) => {
    stepList = box;
    const follow = () => setScrolled(box.scrollTop);
    box.verticalScrollBar.on("change", follow);
    // A list grown shorter takes the scroll back with it.
    box.content.on("resize", follow);
    // A step made lower (a smaller screen) keeps the selected row in view, once the new height is laid out.
    box.viewport.on("resize", () => revealSelected(true));
  };
  /**
   * The lines the step's list takes, counted from its rows as they draw (a header with a line above it, a note's
   * wrapped lines): the more marker knows in the frame a step changes in, without waiting for a layout.
   */
  const listHeight = createMemo(() =>
    stepListHeight(
      rows(),
      step() === FIXED_STEPS.save.id ? summaryHeight(needs().length, changes().length, changeSections()) : 0,
    ),
  );
  const moreAbove = () => scrolled() > 0.5;
  const moreBelow = () => listHeight() - scrolled() > stepHeight() + 0.5;
  const rowRefs = new WeakMap<SetupRow, Renderable>();
  /** A list's field holding an entry it takes: Esc or leaving the field adds it. */
  const canAdd = (row: Extract<SelectableRow, { kind: "text" }>) =>
    typed().trim() !== "" && (!row.accepts || row.accepts(typed()));
  /** A field being left for another row or step: what it holds is taken, as the Menu's tab does, when it can be. */
  const leaveField = () => {
    const row = selected();
    if (editing() && row?.kind === "text" && (!row.accepts || row.accepts(typed()))) row.set(typed().trim());
    setEditing(false);
    setRefused(false);
  };
  const goTo = (next: string) => {
    leaveField();
    // A provider's tools looked up again as its step opens: one installed since shows ✓.
    const provider = allSteps.find(info => info.id === next)?.provider;
    if (provider) for (const need of draft.requirementsOf(provider)) draft.locate(need, true);
    setLeaving(null);
    setSaveFailed(false);
    setStep(next);
    if (stepList) stepList.scrollTop = 0;
    setScrolled(0);
    // The themes open on the one picked, any other step on its first row that changes something (General's Group,
    // not its Origin, which only copies).
    const picked = selectable().findIndex(r => r.kind === "theme" && r.id === preferences().theme);
    const first = selectable().findIndex(r => r.kind !== "info");
    setCursor(Math.max(0, picked >= 0 ? picked : first));
  };

  // The app in the theme under the cursor while the themes are open, else in the one picked. Closing, the setup puts
  // back the theme it started with: Save's settings bring the picked one back, Esc leaves it as it was.
  createEffect(() => {
    const row = selected();
    props.previewTheme?.(row?.kind === "theme" ? row.id : preferences().theme);
  });
  onCleanup(() => props.previewTheme?.(draft.openedTheme));

  // Only scroll when step/cursor moves: newly rebuilt rows aren't laid out yet and would read as top=0.
  let scrolledTo = "";
  const reveal = (row: SetupRow, afterLayout = false) =>
    (afterLayout ? scheduleScrollAfterLayout : scheduleScrollIntoView)(scrollSchedule, () => {
      const el = rowRefs.get(row);
      return !!stepList && !!el && scrollElementIntoView(stepList, el);
    });
  const revealSelected = (afterLayout = false) => {
    const row = selected();
    if (row) reveal(row, afterLayout);
  };
  createEffect(() => {
    const row = selected();
    if (!row) return;
    const where = `${step()} ${cursor()}`;
    if (where === scrolledTo) return;
    scrolledTo = where;
    reveal(row);
  });
  const moveStep = (by: number) => {
    const next = allSteps[allSteps.findIndex(info => info.id === step()) + by];
    if (next) goTo(next.id);
  };
  const save = () => setSaveFailed(!props.onSave(draft.saveValues()));

  /**
   * Enter on a row: a value opens its field, a theme is picked, a value cycles, a switch flips, a list's entry is copied
   * (to add again changed, as New job takes it). Information stays.
   */
  const activate = (row: SelectableRow | undefined) => {
    if (!row) return;
    if (row.kind === "text") {
      setTyped(row.value());
      setRefused(false);
      setAdded(false);
      setEditing(true);
    } else if (row.kind === "theme") draft.prefer("theme", row.id);
    else if (row.kind === "cycle" && !isFixed(row)) row.set(nextOption(row.options, row.value()));
    else if (row.kind === "toggle" && !row.disabled?.()) row.set(!row.value());
    else if (row.kind === "entry" || (row.kind === "info" && row.copyable?.())) copyToClipboard(row.value(), row.label);
  };
  /** `f` on a list's entry: it leaves the list, the next entry takes its place, after the last the row before it. */
  const forget = (row: SelectableRow | undefined) => {
    if (row?.kind !== "entry") return;
    const at = cursor();
    row.forget();
    setCursor(selectable()[at]?.kind === "entry" ? at : Math.max(0, at - 1));
  };
  /** Esc or q, pressed or clicked: with changes made, the first asks for a second, so nothing typed in is lost by habit. */
  const leave = (key: "escape" | "q") => {
    if (changes().length > 0 && leaving() !== key) setLeaving(key);
    else if (key === "q") quit();
    else props.onClose();
  };

  // While a value is edited, its field has the keys (it is newer, and modal).
  useModalKeys(event => {
    if (event.eventType === "release") return;
    const own = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const name = event.name;
    // j and k as ↓ and ↑, as on the project list: a field being edited types them.
    const down = name === "down" || (name === "j" && !editing());
    const up = name === "up" || (name === "k" && !editing());
    const isLeave = name === "escape" || (name === "q" && !editing());
    // Held with ctrl or alt, a letter is another key: only a bare f removes.
    const modified = event.ctrl || event.meta || event.option;
    if (!isLeave) setLeaving(null);
    if (isLeave) {
      own();
      leave(name === "q" ? "q" : "escape");
    } else if (name === "f" && !modified && !editing() && selected()?.kind === "entry") {
      own();
      forget(selected());
    } else if (name === "tab") {
      own();
      moveStep(event.shift ? -1 : 1);
    } else if (!editing() && (name === "left" || name === "h" || name === "right" || name === "l")) {
      // As the Menu's tabs: a field being edited has its own.
      own();
      moveStep(name === "left" || name === "h" ? -1 : 1);
    } else if ((down || up) && (step() === FIXED_STEPS.save.id || selectable().length === 0)) {
      // The Summary's list, or a step with nothing to select (Welcome with nothing to copy from), scrolls when it is
      // longer than the step.
      own();
      stepList?.scrollBy({ x: 0, y: down ? 1 : -1 });
    } else if ((down || up) && selectable().length > 0) {
      own();
      const count = selectable().length;
      const at = Math.min(cursor(), count - 1);
      // On the first or last row with more of the step out of view that way (Welcome's opening on a short screen),
      // the list scrolls a line, as the Summary's, before the cursor wraps round.
      if (stepList && !editing() && (up ? at === 0 && moreAbove() : at === count - 1 && moreBelow()))
        stepList.scrollBy({ x: 0, y: down ? 1 : -1 });
      else setCursor((at + (down ? 1 : count - 1)) % count);
    } else if (name === "return") {
      own();
      if (step() === FIXED_STEPS.save.id) save();
      else {
        // A row scrolled out of view by ↑/↓ above comes back into it as Enter acts on it.
        revealSelected();
        activate(selected());
      }
    }
  });

  /** The banner's text lines: as many as the longest explanation takes, so the card under it never moves. */
  const bannerLines = bannerLineCount(
    props.firstRun,
    [...welcome, ...general, ...themes, ...untrack(preferenceList)],
    props.providers,
  );
  /** Worked out once for each change it reads, as the banner reads it three times in a draw. */
  const banner = createMemo(() =>
    setupBanner({
      firstRun: props.firstRun,
      step: step(),
      row: selected(),
      selectable: selectable(),
      editing: editing(),
      typed: typed(),
      refused: refused(),
      typedAdded: typedAdded(offered(), typed()),
      chosen: chosen(),
      leaving: leaving(),
      copied: draft.copied(),
      saveFailed: saveFailed(),
      changes: changes().length,
      needs: needs().length,
      lines: bannerLines,
    }),
  );

  /** The footer's lines, worked out once for each change it reads, so a draw doesn't fit its hints again. */
  const footer = createMemo(() => {
    const row = selected();
    return footerLines(
      setupFooter(
        {
          step: step(),
          row,
          selectable: selectable(),
          editing: editing(),
          list: list(),
          done: added() || (row?.kind === "text" && canAdd(row)),
          scrolls: moreAbove() || moreBelow(),
        },
        { activate, forget, leave, save },
      ),
      editing(),
    );
  });

  /** The edited field's Enter: what it takes is set, a list's field opens again for the next entry. */
  const submit = (r: TextRow, value: string) => {
    // Nothing chosen in a list it takes only from (Copy from), or what it holds, or nothing more to add to a list (New
    // job, open again after an entry): closed, as Esc.
    const nothing = !value.trim() || value.trim() === r.value();
    if ((r.listFirst && nothing) || (r.adds && !value.trim())) {
      setEditing(false);
      setRefused(false);
      return;
    }
    // What it can't take (a job already listed) keeps the field open, as the Menu's, and the banner says why.
    if (r.accepts && !r.accepts(value)) {
      setRefused(true);
      return;
    }
    r.set(value.trim());
    setEditing(false);
    // A field adding to a list opens again, empty, for the next one: letters typed next are its.
    if (r.adds && value.trim()) {
      setTyped("");
      setAdded(true);
      setEditing(true);
    }
  };
  /** The card, so the band's tooltips stay on it: they end by its right edge. */
  let card: BoxRenderable | undefined;
  const rowContext: SetupRowContext = {
    selected,
    editing,
    hovered,
    setHovered,
    marked: () => current().provider !== undefined,
    copiedLabel,
    theme: () => preferences().theme,
    refused,
    offered,
    status: looked.status,
    listBottom: () => (stepList ? stepList.screenY + stepHeight() + 3 : undefined),
    listTop: () => (card ? card.screenY : undefined),
    activate,
    select: row => {
      // Leaving a field sets its value, and a provider's rows are made again from it: the clicked row is found by
      // where it was, moved by the rows the value added or took away above it (an entry added to a list).
      const before = selectable();
      const at = before.indexOf(row);
      const edited = Math.min(cursor(), before.length - 1);
      leaveField();
      const after = selectable();
      const found = after.indexOf(row);
      const moved = at > edited ? after.length - before.length : 0;
      setCursor(found >= 0 ? found : Math.max(0, Math.min(at + moved, after.length - 1)));
    },
    submit,
    cancel: r => {
      if (r.adds && canAdd(r)) r.set(typed().trim());
      setEditing(false);
      setRefused(false);
    },
    input: value => {
      setTyped(value);
      setRefused(false);
    },
    setList,
    setChosen,
    rowRefs,
  };

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <Show when={dimensions().height >= LOGO_MIN_HEIGHT && !isBasicLayout(dimensions())}>
          <LogoBanner />
          <box height={2} />
        </Show>

        <box width={LOGO_WIDTH}>
          <MessageBox kind={banner().kind} title={banner().title} message={banner().message} />
        </box>
        <box height={1} />

        <box
          ref={box => {
            card = box;
          }}
          width={LOGO_WIDTH}
          flexDirection="column"
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().accent}
        >
          <StepBand
            steps={allSteps}
            step={step()}
            missing={(info: StepInfo) =>
              info.provider !== undefined && needs().some(n => n.name === info.provider?.name)
            }
            onMove={moveStep}
            onGo={goTo}
            cardEnd={() => (card ? card.screenX + card.width : undefined)}
          />
          <box height={1} />

          {/* Every step as tall: the card and the banner above it never move. What is longer scrolls. */}
          <scrollbox
            ref={attachStepList}
            height={stepHeight()}
            flexShrink={0}
            scrollY
            scrollX={false}
            verticalScrollbarOptions={{ visible: false }}
          >
            <box
              flexDirection="column"
              // A value edited keeps its place, as the Menu's: scrolled away, it would be typed in out of sight.
              onMouseScroll={(event: MouseEvent) => editedText() && event.stopPropagation()}
            >
              <For each={rows()}>
                {(row, at) => <SetupRowView row={row} first={at() === 0} next={rows()[at() + 1]} ctx={rowContext} />}
              </For>
              <Show when={step() === FIXED_STEPS.save.id}>
                <SetupSummary needs={needs()} changes={changes()} />
              </Show>
            </box>
          </scrollbox>

          <box height={1} />
          <box flexDirection="row" paddingX={4}>
            {/* Always there, its width fixed: one arrow first, the second only both ways, so `more` never moves. */}
            <MoreMarker text={moreLabel(moreAbove(), moreBelow())} />
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        <box height={1} />
        {/* As wide as the card, its right edge the card's: a second line when one doesn't hold it, room for it always. */}
        <box flexDirection="column" width={LOGO_WIDTH} height={FOOTER_LINES}>
          <For each={footer()}>
            {line => (
              <box flexDirection="row" height={1}>
                <box flexGrow={1} />
                <For each={line}>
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
            )}
          </For>
        </box>
      </box>
    </box>
  );
}
