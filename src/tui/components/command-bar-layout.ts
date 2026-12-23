/**
 * Where the command bar puts what it shows, worked out from the widths alone: one row for the modes and the providers
 * when the bar is wide, else the modes on a row of their own; whether the count (and the Dashboard's filter) goes up
 * beside them; how long a branch badge's name may be; which projects fit the project row; and whether the Dashboard's
 * count has room for its total and to say what came in since it was last left. Nothing here draws.
 */
import { DASHBOARD_MODES } from "../../core/dashboard-settings";
import { filterBadgeLabel } from "../utils/command-bar-utils";
import { fitProjectWindow } from "../utils/group-repos";
import { cellWidth } from "../utils/terminal-text";

export interface CommandBarLayoutInput {
  /** The bar's width inside its frame. */
  width: number;
  /** The Dashboard is shown: its modes, provider badges, filter and event count instead of the Git view's. */
  dashboard: boolean;
  /** Every provider on, by name: the top row's badges. */
  providers: readonly string[];
  /** The Dashboard's providers, by name: a badge each, which hides or shows its events. */
  sources: readonly string[];
  searchQuery: string | null;
  pathFilter: string | null;
  /** The count's text: the commits (`12 commits`) or the Dashboard's events (`20 / 23 events`). */
  count: string;
  /** The Dashboard's count without its total (`20 events`) while some are hidden: it gives way to the filter. */
  countWithoutTotal?: string;
  /** After the Dashboard's count, what came in since it was last left (` · 3 new, 1 failed`); empty when nothing did. */
  since: string;
  /** The Dashboard's filter term, empty when it filters nothing. */
  filter: string;
  checkedOutBranch: string;
  viewingBranch: string | null;
  /** The group's projects by name, in the row's order. */
  projects: readonly string[];
  /** The open project's place among them, -1 when it isn't one. */
  current: number;
  /** Where the arrows moved the project window, or null for around the open one. */
  manualStart: number | null;
}

export interface CommandBarLayout {
  /** One row for the modes and the providers; else the modes have a row of their own. */
  wide: boolean;
  /** In the narrow layout, the count goes up beside the modes, right-aligned. */
  countBesideModes: boolean;
  /** The Dashboard's filter goes up with the count. */
  filterBesideModes: boolean;
  /** The Dashboard's count reads `countWithoutTotal`: with its total the filter would leave the modes' row. */
  totalGivesWay: boolean;
  /** The Dashboard's filter badge as shown: `filter` alone where its term would take the projects' room. */
  filterLabel: string;
  /** The term gave way: the badge reads `filter`, its tooltip has the term. */
  filterShort: boolean;
  /** A branch badge's longest name. */
  branchMaxLength: number;
  /** The project row's room. */
  projectRoom: number;
  /** The projects shown: from `start`, `size` of them. */
  window: { start: number; size: number };
  /** The longest a project's name may be: one alone on its row is cut to leave its arrows room. */
  projectNameMax: number;
  /** The count shows its `since`: it gives way only where it would hide the open project's name, or cut it more. */
  sinceShown: boolean;
}

/** Each label, its padding and the gap after it. */
const badgesWidth = (labels: readonly string[]) => labels.reduce((w, l) => w + l.length + 3, -1);
/** The Dashboard's filter badge with its padding and the column after it. */
const FILTER_ALONE_WIDTH = "filter".length + 3;

export function commandBarLayout(input: CommandBarLayoutInput): CommandBarLayout {
  const without = layoutOf(input);
  if (!input.since) return { ...without, sinceShown: false };
  const whole = layoutOf({
    ...input,
    count: input.count + input.since,
    countWithoutTotal: input.countWithoutTotal && input.countWithoutTotal + input.since,
  });
  // It gives way only to the open project's name: where with it the name is hidden or cut, and without it more shows.
  const name = cellWidth(input.projects[input.current] ?? "");
  const shown = (layout: Omit<CommandBarLayout, "sinceShown">) => {
    const { start, size } = layout.window;
    return input.current < start || input.current >= start + size ? 0 : Math.min(name, layout.projectNameMax);
  };
  const gives =
    input.current >= 0 &&
    shown(whole) < name &&
    (shown(whole) < shown(without) || whole.projectRoom < without.projectRoom);
  return gives ? { ...without, sinceShown: false } : { ...whole, sinceShown: true };
}

function layoutOf(input: CommandBarLayoutInput): Omit<CommandBarLayout, "sinceShown"> {
  const { width, dashboard } = input;
  const search = filterBadgeLabel("search", input.searchQuery);
  const path = filterBadgeLabel("path", input.pathFilter);
  const topModesWidth = dashboard ? badgesWidth([...DASHBOARD_MODES]) : 22 + search.length + path.length;
  const wide = width >= Math.max(120, badgesWidth(input.providers) + topModesWidth + 4);
  /** The Dashboard's provider badges: each name + 2, a column between them. */
  const sourceBadgesWidth = Math.max(0, badgesWidth(input.sources));
  /** The modes' badges (the Git view's or the Dashboard's), one column between them. */
  const modeLabels = dashboard ? DASHBOARD_MODES.map(mode => ` ${mode} `) : [" normal ", search, path, " ancestry "];
  const modesWidth = modeLabels.reduce((w, l) => w + cellWidth(l), Math.max(0, modeLabels.length - 1));
  /** The room right of the modes, in the narrow layout where they have a row of their own. */
  const besideModes = width - modesWidth - 2;
  const fullFilterLabel = filterBadgeLabel("filter", input.filter).trim();
  const fullFilterWidth = dashboard ? cellWidth(fullFilterLabel) + 3 : 0;
  // The total gives way where the filter would leave the modes' row for the projects' (`53 events` is never wider than
  // the count with nothing hidden): hiding a provider or changing the mode moves nothing.
  const filterFitsWith = (count: string) => besideModes >= count.length + 2 + fullFilterWidth;
  const totalGivesWay =
    dashboard &&
    !wide &&
    !!input.countWithoutTotal &&
    !filterFitsWith(input.count) &&
    filterFitsWith(input.countWithoutTotal);
  const countWidth = (totalGivesWay ? (input.countWithoutTotal ?? "") : input.count).length + 2;
  // The count counts what the modes' filters show, and stays in one place between Git and the Dashboard.
  const countBesideModes = !wide && besideModes >= countWidth;
  const filterBesideModes = dashboard && countBesideModes && besideModes >= countWidth + fullFilterWidth;
  const current = Math.max(0, input.current);

  /** The current project's badge, and room for a hidden count either side (`◂1`, `2▸`). */
  const currentProjectRoom = (input.current >= 0 ? cellWidth(input.projects[input.current] ?? "") + 2 : 0) + 10;
  /**
   * On the project row, the filter's term gives way first: where with it whole the projects would have less room than
   * the current one's name, or fewer of them would show than beside `filter` alone.
   */
  const filterShort = (() => {
    if (!dashboard || filterBesideModes || !input.filter) return false;
    const count = countBesideModes ? 0 : countWidth + 1;
    const roomBeside = (filter: number) => width - (sourceBadgesWidth + count + filter) - 2;
    if (roomBeside(fullFilterWidth) < currentProjectRoom) return true;
    const shown = (filter: number) =>
      fitProjectWindow(input.projects, current, roomBeside(filter), null, cellWidth).size;
    return shown(fullFilterWidth) < shown(FILTER_ALONE_WIDTH);
  })();
  const filterLabel = filterShort ? "filter" : fullFilterLabel;
  const filterWidth = dashboard ? cellWidth(filterLabel) + 3 : 0;

  const viewingOther = !!input.viewingBranch && input.viewingBranch !== input.checkedOutBranch;
  /** What the project row's right side takes: the branch badges and the count, or the provider badges and the count. */
  const rightWidth = (() => {
    const count = countBesideModes ? 0 : countWidth;
    if (dashboard) return sourceBadgesWidth + (count === 0 ? 0 : count + 1) + (filterBesideModes ? 0 : filterWidth);
    const branch = input.checkedOutBranch || input.viewingBranch;
    const branches = viewingOther ? [input.viewingBranch ?? "", input.checkedOutBranch] : branch ? [branch] : [];
    return Math.max(
      0,
      branches.reduce((w, name) => w + name.length + 3, count === 0 ? -1 : count),
    );
  })();
  /** What the branch badges and the count may take of the row: what they need, at most 45%. */
  const rightBudget = Math.floor(width * 0.45);
  const badges = viewingOther ? 2 : 1;
  // A long branch name shortens so the count beside it stays whole.
  const branchRoom = rightBudget - (countBesideModes ? 0 : countWidth) - badges * 3;
  // On the Dashboard less all its provider badges take, so none is cut.
  const projectRoom = width - (dashboard ? rightWidth : Math.min(rightWidth, rightBudget)) - 2;
  const window = fitProjectWindow(input.projects, current, projectRoom, input.manualStart, cellWidth);
  // Alone and still too wide: the name gives way, never the arrows (each with its padding and a column, 4).
  const arrows = window.size < input.projects.length ? 2 * 4 : 0;
  const alone = window.size === 1 ? cellWidth(input.projects[window.start] ?? "") + 2 + arrows : 0;
  return {
    wide,
    countBesideModes,
    filterBesideModes,
    totalGivesWay,
    filterLabel,
    filterShort,
    branchMaxLength: Math.max(8, Math.floor(branchRoom / badges)),
    projectRoom,
    window,
    projectNameMax: alone > projectRoom ? Math.max(1, projectRoom - 2 - arrows) : Number.POSITIVE_INFINITY,
  };
}
