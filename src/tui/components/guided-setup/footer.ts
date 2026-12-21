/**
 * The setup's footer, as the Menu's: what Enter does first, then switching steps and moving, then leaving, on one line
 * while it fits the card, else two. Nothing here draws or holds state.
 */
import { matchingSuggestions, type Suggestion } from "../../../core/settings/suggestions";
import { fitHints } from "../../utils/fit-hints";
import { LOGO_WIDTH } from "../logo-art";
import { FIXED_STEPS, type FooterHint, hintsWidth, isFixed, type SelectableRow } from "./model";

/** What the footer shows from: the setup as it is now. */
export interface FooterState {
  step: string;
  row: SelectableRow | undefined;
  selectable: readonly SelectableRow[];
  editing: boolean;
  /** The edited field's list is open, and what it offers. */
  listOpen: boolean;
  offered: readonly Suggestion[];
  /** The list's line from its server (`Loading from Jenkins…`): the list opens to show it. */
  status?: string | null;
  typed: string;
  /** A list's field added an entry since it opened, or holds one it takes: Esc is done, not cancelling. */
  done: boolean;
  /** The step's list scrolls. */
  scrolls: boolean;
}

/** What a click on a hint does, as its key does. */
export interface FooterActions {
  activate: (row: SelectableRow) => void;
  forget: (row: SelectableRow) => void;
  leave: (key: "escape" | "q") => void;
  save: () => void;
}

/** The least needed go first: what Enter does on the row, the widest on any of the step's, and the rest. */
export function setupFooter(
  state: FooterState,
  actions: FooterActions,
): { action: FooterHint[]; rest: FooterHint[]; widest: FooterHint[] } {
  const row = state.row;
  if (state.editing) {
    // What its list offers: not what it would refuse (a job already listed), as the list leaves it out, and only what
    // holds the text typed since it opened, as the list narrows. Only for a closed list: an open one says how to close
    // it instead.
    const listed =
      !state.listOpen &&
      row?.kind === "text" &&
      (!!state.status || matchingSuggestions(state.offered, state.typed === row.value() ? "" : state.typed).length > 0);
    // As the list is: open, ↑/↓ choose in it and Esc closes it; closed, ↓ opens it and Esc leaves the field.
    return {
      action: [],
      widest: [],
      rest: state.listOpen
        ? [
            // A value picked goes into the field to be edited, but a list it takes only from (Copy from) takes it.
            { key: "enter", desc: row?.kind === "text" && row.listFirst ? " confirm" : " choose", rank: 1 },
            { key: "↑/↓", desc: " navigate", rank: 1 },
            { key: "esc", desc: " close list", rank: 1 },
          ]
        : [
            { key: "enter", desc: " confirm", rank: 1 },
            ...(listed ? [{ key: "↓", desc: " open list", rank: 2 }] : []),
            { key: "esc", desc: row?.kind === "text" && row.adds && state.done ? " done" : " cancel", rank: 1 },
          ],
    };
  }
  const switching = { key: "←/→", desc: " switch step", rank: 2 };
  const navigate = { key: "↑/↓", desc: " navigate", rank: 1 };
  // As the Menu's: Esc closes. Pressed or clicked, the same question with changes made.
  const close = { key: "esc", desc: " close", rank: 1, run: () => actions.leave("escape") };
  // As the project list and the cache screen: the app can always be left.
  const quit = { key: "q", desc: " quit", rank: 1, run: () => actions.leave("q") };
  if (state.step === FIXED_STEPS.save.id) {
    // ↑/↓ scroll the Summary when it is longer than the step.
    const scroll = state.scrolls ? [{ key: "↑/↓", desc: " scroll", rank: 1 }] : [];
    const action = [{ key: "enter", desc: " save", rank: 1, run: actions.save }];
    return { action, widest: action, rest: [switching, ...scroll, close, quit] };
  }
  const enterOf = (of: SelectableRow | undefined): FooterHint[] => {
    if (!of) return [];
    const run = () => actions.activate(of);
    switch (of.kind) {
      case "text":
        return [{ key: "enter", desc: of.listFirst ? " select" : " edit", rank: 1, run }];
      case "cycle":
        return isFixed(of) ? [] : [{ key: "enter", desc: " cycle", rank: 1, run }];
      case "toggle":
        return of.disabled?.() ? [] : [{ key: "enter", desc: " toggle", rank: 1, run }];
      case "theme":
        return [{ key: "enter", desc: " select", rank: 1, run }];
      case "info":
        return of.copyable?.() ? [{ key: "enter", desc: " copy", rank: 1, run }] : [];
      case "entry":
        return [
          { key: "enter", desc: " copy", rank: 1, run },
          { key: "f", desc: " remove", rank: 1, run: () => actions.forget(of) },
        ];
    }
  };
  // The same on every row and step: only the action before them changes, on its left.
  const widest = state.selectable
    .map(enterOf)
    .reduce((most, hints) => (hintsWidth(hints) > hintsWidth(most) ? hints : most), []);
  // ↑/↓ only where there is another row to move to (not on Welcome with Copy from alone, or a provider turned off).
  const moves = state.selectable.length > 1 || state.scrolls ? [navigate] : [];
  return { action: enterOf(row), widest, rest: [switching, ...moves, close, quit] };
}

/**
 * The footer's lines, never wider than the card: one when the step's widest action and the rest fit it, else what
 * Enter does with switching steps and moving, then leaving under them. Decided for the step, so moving between its
 * rows changes only the action.
 */
export function footerLines(
  footer: { action: FooterHint[]; rest: FooterHint[]; widest: FooterHint[] },
  editing: boolean,
): FooterHint[][] {
  const { action, rest, widest } = footer;
  const fit = (hints: FooterHint[]) => {
    const kept = new Set(fitHints(hints, LOGO_WIDTH));
    return hints.filter(h => kept.has(h));
  };
  // A field's hints are its own, on one line while they fit. A step's leave on the second line on every step (the
  // Summary's too), so esc and q stay where they were.
  if (editing && hintsWidth([...widest, ...rest]) <= LOGO_WIDTH) return [fit([...action, ...rest])];
  const leaveHints = rest.filter(h => h.key === "esc" || h.key === "q");
  return [fit([...action, ...rest.filter(h => !leaveHints.includes(h))]), fit(leaveHints)];
}
