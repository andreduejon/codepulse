import { OPENSHIFT_EVENTS_TAB, OPENSHIFT_ID } from "../../../core/openshift/id";
import { openShiftBadgeCounts } from "../../../core/openshift/resources";
import type { OpenShiftStatus } from "../../../core/openshift/types";
import type { GraphBadge } from "../../../core/provider-model";
import { AUTHOR_COL_WIDTH, DATE_COL_WIDTH } from "../../constants";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { statusColor } from "../../utils/status-color";
import { cachedWidths, FIRST_COLUMN_PADDING } from "../graph-column-widths";
import type { OverviewPart, ProviderGraphColumns } from "../module";
import { chipParts, type StatusChip, StatusChips, statusCountChips, twoColumnHeaders } from "../shared/status-chips";
import { chipsWidth, statusCountTexts } from "../status-counts";

/** Status colors are semantic tokens, not provider accent (OpenShift brand is red). */
export function openShiftStatusColor(t: Theme, status: OpenShiftStatus): string {
  return statusColor(t, status);
}

/** What a resource count counts, as the tree's legend names them. */
const RESOURCE_WORDS = {
  fail: "failed",
  running: "running",
  neutral: "cancelled or unknown",
  pass: "passed",
} as const;

/** What only the cache has: muted, after the chips of what the cluster has now. */
const cachedChip = (theme: Theme, count: number | undefined): StatusChip[] =>
  count
    ? [
        {
          text: String(count),
          fg: theme.foregroundMuted,
          bg: theme.backgroundElementActive,
          tip: `${count} only in the cache`,
          weight: 0,
        },
      ]
    : [];

/** Resources: the status counts of what the cluster lists now, then how many only the cache has. */
function resourceChips(theme: Theme, badge: GraphBadge | undefined): StatusChip[] {
  return [
    ...statusCountChips(theme, badge?.lanes?.live, RESOURCE_WORDS),
    ...cachedChip(theme, openShiftBadgeCounts(badge).cached),
  ];
}

/**
 * Events: what the status of its failing resources says in the fail color, the warnings the cluster still reports in
 * the warning color, the Normal events it lists now in the pass color, then how many only the cache has.
 */
function eventChips(theme: Theme, badge: GraphBadge | undefined): StatusChip[] {
  const counts = eventCounts(badge);
  // As the Events tab names them: a failure is what a failing resource's status says, not an event OpenShift reports.
  const chip = (count: number | undefined, bg: string, one: string, many: string, weight: number): StatusChip[] =>
    count
      ? [{ text: String(count), fg: theme.background, bg, tip: `${count} ${count === 1 ? one : many}`, weight }]
      : [];
  return [
    ...chip(counts.failures, statusColor(theme, "fail"), "failure", "failures", 4),
    ...chip(counts.warnings, theme.warning, "warning", "warnings", 3),
    ...chip(counts.normal, statusColor(theme, "pass"), "normal", "normal", 1),
    ...cachedChip(theme, counts.cachedEvents),
  ];
}

/** The chips' texts, for the columns' widths: the same as what is drawn, without a theme. */
const resourceTexts = (badge: GraphBadge) => {
  const cached = openShiftBadgeCounts(badge).cached ?? 0;
  return [...statusCountTexts(badge.lanes?.live), ...(cached > 0 ? [String(cached)] : [])];
};
/** The Events column's counts, in the order drawn. */
function eventCounts(badge: GraphBadge | undefined) {
  const { failures = 0, warnings = 0, normal = 0, cachedEvents = 0 } = openShiftBadgeCounts(badge);
  return { failures, warnings, normal, cachedEvents };
}

const eventTexts = (badge: GraphBadge) =>
  Object.values(eventCounts(badge))
    .filter(count => count > 0)
    .map(String);

function OpenShiftChipsColumn(
  props: Readonly<{
    chips: StatusChip[];
    /** The tab a click on them opens. */
    opens: () => string | undefined;
    dimmed: boolean;
    width: number;
    paddingRight: number;
  }>,
) {
  return (
    <StatusChips
      opens={props.opens}
      chips={props.chips}
      width={props.width}
      paddingRight={props.paddingRight}
      dimmed={props.dimmed}
    />
  );
}

/**
 * OpenShift's line in a node's tooltip, as its columns show the commit: its Resources' counts, then, after a muted
 * `·` (two columns there), its Events'.
 */
export function openShiftOverview(badge: GraphBadge | undefined, theme: Theme): OverviewPart[] {
  const resources = chipParts(resourceChips(theme, badge));
  const events = chipParts(eventChips(theme, badge));
  if (resources.length === 0 && events.length === 0) {
    // Below the window its resources are counted for, a commit a namespace runs still is in the cluster.
    const namespaces = badge?.namespaces?.map(marker => marker.namespace) ?? [];
    return [{ text: namespaces.length > 0 ? `runs in ${namespaces.join(", ")}` : "nothing in the cluster" }];
  }
  const between = resources.length > 0 && events.length > 0 ? [{ text: "·", color: theme.foregroundMuted }] : [];
  return [...resources, ...between, ...events];
}

export const OpenShiftColumnHeaders = twoColumnHeaders("Resources", "Events", FIRST_COLUMN_PADDING);

/**
 * OpenShift's columns, named as its detail tabs: Resources (what the cluster has of the commit now, then muted what
 * only the cache has) and Events (its failures, the warnings the cluster still reports, the Normal events it lists now,
 * then muted
 * the cached ones); and its
 * namespaces' names.
 */
export const OPENSHIFT_GRAPH_COLUMNS: ProviderGraphColumns = {
  widths: cachedWidths(badges => {
    let first = 0;
    let second = 0;
    for (const badge of badges.values()) {
      first = Math.max(first, chipsWidth(resourceTexts(badge)));
      second = Math.max(second, chipsWidth(eventTexts(badge)));
    }
    return {
      first: Math.max(AUTHOR_COL_WIDTH, first + FIRST_COLUMN_PADDING),
      second: Math.max(DATE_COL_WIDTH, second),
    };
  }),
  Headers: OpenShiftColumnHeaders,
  overview: (_sha, badge, theme) => openShiftOverview(badge, theme),
  Cells: props => {
    const t = useT();
    return (
      <>
        <OpenShiftChipsColumn
          chips={resourceChips(t(), props.badge)}
          opens={() => props.opens()[0]}
          dimmed={props.dimmed}
          width={props.widths.first}
          paddingRight={FIRST_COLUMN_PADDING}
        />
        <OpenShiftChipsColumn
          chips={eventChips(t(), props.badge)}
          opens={() => props.opens()[1]}
          dimmed={props.dimmed}
          width={props.widths.second}
          paddingRight={0}
        />
      </>
    );
  },
  // A click on a commit's resource counts opens Resources, on its event counts Events; on an empty one it only selects.
  opens: (_sha, badge) => [
    badge && resourceTexts(badge).length > 0 ? OPENSHIFT_ID : undefined,
    badge && eventTexts(badge).length > 0 ? OPENSHIFT_EVENTS_TAB : undefined,
  ],
  // By name only: whether it is ready, rolling out or failing shows in the counts and the details. A click opens the
  // Resources tab on it.
  refs: (_sha, badge) =>
    badge?.namespaces?.map(marker => ({
      name: marker.namespace,
      open: { tab: OPENSHIFT_ID, entry: `namespace:${marker.namespace}` },
    })) ?? [],
  // Namespaces that run a commit the graph does not show (older than the loaded history, or filtered out), named at
  // the end of the graph since they have no row to carry the badge.
  unseen: (shown, badges) => {
    const parts: string[] = [];
    for (const [sha, badge] of badges) {
      if (!badge.namespaces || shown.has(sha.toLowerCase())) continue;
      for (const marker of badge.namespaces) parts.push(`${marker.namespace} runs ${sha.slice(0, 7)}`);
    }
    return parts.length > 0 ? `Not in the graph: ${parts.join(", ")}` : null;
  },
};
