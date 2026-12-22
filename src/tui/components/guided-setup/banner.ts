/**
 * The banner above the setup's card: what the row with the keyboard is for, why a value was refused, what Save does,
 * or what leaving without it means. Its lines are as many as its longest text takes, so the card under it never
 * moves. Nothing here draws or holds state.
 */
import type { Suggestion } from "../../../core/settings/suggestions";
import { providerExplanation, SETTING_EXPLANATIONS } from "../../setting-explanations";
import { cutValue } from "../../utils/cut-value";
import { truncateCells } from "../../utils/terminal-text";
import { wrapWords } from "../../utils/wrap-words";
import {
  COPY_EXPLANATION,
  FIXED_STEPS,
  ROW_WIDTH,
  type SelectableRow,
  type SetupProvider,
  type SetupRow,
} from "./model";

/** The setup's own words, the first time or later. */
export function setupTexts(firstRun: boolean) {
  return {
    /** Welcome's banner after a pick from Copy from. */
    copied: "The next steps are filled in with its settings. You can still change them.",
    /** Welcome's banner, until Copy from opens: a greeting, the first time, or what the steps hold. */
    welcome: firstRun
      ? "This repository is new to codepulse. Its settings follow, a step at a time."
      : "Change this repository's settings one step at a time. You can also change them in the Menu.",
    save: firstRun
      ? "Enter saves these changes. Esc keeps the defaults instead, and this setup doesn't open again."
      : "Enter saves these changes. Esc closes the setup without them.",
    /** Something still needed: what saving it as it is means. */
    needed: "Enter saves anyway. A provider under Still needed shows less, or nothing, until it has it.",
    /** Nothing changed: the first time, Save still writes the defaults, and the setup doesn't open again. */
    unchanged: firstRun
      ? "Nothing changed. Enter or Esc keeps the defaults, and this setup doesn't open again."
      : "Nothing changed. Enter or Esc closes the setup.",
    failed: "The settings file couldn't be written. Nothing is saved yet. Enter tries again.",
    /** On the Summary, Enter is beside it: it says so without naming the step. */
    leave: (key: "Esc" | "q", onSummary = false) =>
      `${key} again ${key === "q" ? "quits codepulse" : firstRun ? "keeps the defaults" : "closes the setup"} without these changes. Enter${onSummary ? "" : " on the Summary"} saves them.`,
  };
}

/** The banner's text lines: as many as the longest of every text it can show takes. */
export function bannerLineCount(
  firstRun: boolean,
  rows: readonly SetupRow[],
  providers: readonly SetupProvider[],
): number {
  const texts = setupTexts(firstRun);
  return Math.max(
    ...[
      ...rows.map(r => (r.kind === "header" || r.kind === "note" ? "" : r.explanation)),
      SETTING_EXPLANATIONS.dashboard,
      SETTING_EXPLANATIONS.dashboardWindow,
      ...providers.flatMap(p => [providerExplanation(p.name, p.setup.shows), ...Object.values(p.setup.explanations)]),
      texts.welcome,
      texts.copied,
      texts.save,
      texts.needed,
      texts.unchanged,
      texts.failed,
      texts.leave("Esc"),
      COPY_EXPLANATION,
    ].map(text => wrapWords(text, ROW_WIDTH).length),
  );
}

/**
 * What a refused value is in the field's words: what its placeholder asks for (`Enter console address…`: console
 * address), else its list's noun (`job`, which says a duplicate is listed) or its label.
 */
const listNoun = (row: SelectableRow) => (row.kind === "text" && row.noun) || row.label.toLowerCase();
const refusedNoun = (row: SelectableRow) =>
  (row.kind === "text" ? /^Enter (.+?)…$/.exec(row.placeholder)?.[1] : undefined) ?? listNoun(row);
/** The same entry, as the lists compare them: an address with or without its trailing slash. */
const sameEntry = (value: string) => value.trim().replace(/\/+$/, "");

/** What the banner shows from: the setup as it is now. */
export interface BannerState {
  firstRun: boolean;
  step: string;
  /** The row with the keyboard, and the step's rows it can move to. */
  row: SelectableRow | undefined;
  selectable: readonly SelectableRow[];
  editing: boolean;
  /** What the edited field holds, and whether Enter refused it. */
  typed: string;
  refused: boolean;
  /** What it holds is a value its list has added already, by its path too (`demo/shop`). */
  typedAdded?: boolean;
  /** The value chosen in the field's open list. */
  chosen: Suggestion | null;
  /** Esc or q pressed once with changes made. */
  leaving: "escape" | "q" | null;
  /** The repository Copy from took. */
  copied: string;
  saveFailed: boolean;
  changes: number;
  needs: number;
  /** The lines it takes, whatever it says. */
  lines: number;
}

export function setupBanner(state: BannerState): {
  kind: "info" | "error" | "warning";
  title: string;
  message: string;
} {
  const texts = setupTexts(state.firstRun);
  const { row, leaving: away } = state;
  /** The typed value is one the list has already. */
  const listedAlready = () => {
    const value = sameEntry(state.typed);
    return (
      !!state.typedAdded ||
      (value !== "" && state.selectable.some(other => other.kind === "entry" && sameEntry(other.value()) === value))
    );
  };
  /** The banner's title for a refused value: what is wrong with it. */
  const refusalTitle = (refused: SelectableRow): string =>
    refused.kind === "text" && refused.listFirst
      ? "No repository with settings has this name"
      : listedAlready()
        ? "Already listed"
        : `Not a valid ${refusedNoun(refused)}`;
  const refusal = (refused: SelectableRow): string =>
    refused.kind !== "text"
      ? refused.explanation
      : refused.listFirst
        ? "Only a repository with settings can be copied. The list names each one."
        : listedAlready()
          ? `The list has this ${listNoun(refused)} already.`
          : refused.explanation;
  const [kind, title, explanation]: ["info" | "error" | "warning", string, string] = away
    ? [
        "warning",
        away === "q" ? "Quit without saving?" : state.firstRun ? "Keep the defaults?" : "Close without saving?",
        texts.leave(away === "q" ? "q" : "Esc", state.step === FIXED_STEPS.save.id),
      ]
    : row && state.editing && state.chosen?.about
      ? ["info", cutValue(state.chosen.value, ROW_WIDTH), state.chosen.about]
      : row && state.editing && state.refused
        ? ["error", refusalTitle(row), refusal(row)]
        : state.step === FIXED_STEPS.welcome.id && !state.editing
          ? state.copied
            ? ["info", `Copied from ${state.copied}`, texts.copied]
            : ["info", state.firstRun ? "New repository" : "Guided setup", texts.welcome]
          : state.step !== FIXED_STEPS.save.id && row
            ? [
                "info",
                row.kind === "theme" ? "Colour theme" : row.kind === "toggle" && row.title ? row.title : row.label,
                row.explanation,
              ]
            : state.saveFailed
              ? ["error", FIXED_STEPS.save.label, texts.failed]
              : [
                  "info",
                  FIXED_STEPS.save.label,
                  state.changes === 0 ? texts.unchanged : state.needs > 0 ? texts.needed : texts.save,
                ];
  // A chosen value's words may run longer than every explanation: cut to the banner's lines, the last ending in ….
  const wrapped = wrapWords(explanation, ROW_WIDTH);
  const lines =
    wrapped.length <= state.lines
      ? wrapped
      : [...wrapped.slice(0, state.lines - 1), truncateCells(`${wrapped[state.lines - 1]}…`, ROW_WIDTH)];
  // Pad with space lines (empty lines collapse) so the card height below the banner never shifts.
  return {
    kind,
    title,
    message: [...lines, ...Array(Math.max(0, state.lines - lines.length)).fill(" ")].join("\n"),
  };
}
