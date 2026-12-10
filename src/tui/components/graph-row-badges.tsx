import type { Renderable } from "@opentui/core";
import { For, Show } from "solid-js";
import { useProviderModules } from "../context/provider-modules";
import { useAppState } from "../context/state";
import { type BadgeGroup, type BadgeLayout, badgeGroup, type RowBadge } from "../graph/badge-layout";
import { targetRowIndex } from "../graph/merge-preview";
import { getColorForColumn } from "../graph/render";
import { useOpensHint } from "../hooks/use-opens-hint";
import { useT } from "../hooks/use-t";
import { providerColors } from "../providers/colors";
import type { RefOpens } from "../providers/module";
import { cellWidth } from "../utils/terminal-text";
import Badge from "./badge";
import type { TipPart, TitledBadge } from "./badge-tooltip";
import { useHoverTip } from "./hover-tip";

export function GraphRowBadges(
  props: Readonly<{
    // Accessors rather than values: a value is a getter of its own on every row's props.
    layout: () => BadgeLayout;
    laneColor: () => string;
    dimmed: () => boolean;
    mouseEnabled?: () => boolean | undefined;
    onPoint: (opens: RefOpens) => void;
  }>,
) {
  const { state, actions } = useAppState();
  const t = useT();
  const hoverTip = useHoverTip();
  const modules = useProviderModules();
  const hintOf = useOpensHint();
  const providerColor = () => providerColors(t(), state.activeProviderView(), modules).bg;

  const colorOf = (badge: RowBadge) => (badge.provider ? providerColor() : props.laneColor());
  const dimmedOf = (badge: RowBadge) =>
    badge.type === "stash" || badge.type === "uncommitted" || !!badge.muted || props.dimmed();
  const isCut = (badge: RowBadge) => !badge.whole && cellWidth(badge.name) > props.layout().maxLength;
  const tipOf = (badges: () => readonly RowBadge[], opens: () => RefOpens | undefined) => (target: Renderable | null) =>
    hoverTip(
      target,
      target
        ? {
            badges: badges().map(badge => ({ name: badge.name, color: colorOf(badge), dimmed: dimmedOf(badge) })),
            hint: hintOf(opens()),
          }
        : null,
    );

  const hintTip = (opens: RefOpens | undefined) => (target: Renderable | null) =>
    hoverTip(target, target ? { text: "", hint: hintOf(opens) } : null);

  /**
   * What a pull request's badge stands for: the badge, `into ◀ from` as branch badges in their lanes' colors (its branch
   * is this row's; the target's is its commit's, muted when the graph doesn't show it), its title below.
   */
  const titledOf = (badge: RowBadge): TitledBadge => {
    const about = badge.about;
    const line: TipPart[] = [{ name: badge.name, color: colorOf(badge), dimmed: !!badge.muted }];
    if (about?.into) {
      const rows = state.graphRows();
      const target = badge.preview ? targetRowIndex(rows, badge.preview) : -1;
      const color = target >= 0 ? getColorForColumn(rows[target]?.nodeColor ?? 0, t().graphColors) : undefined;
      line.push({ name: about.into, color, dimmed: color === undefined }, { text: "◀" });
    }
    if (about?.from) line.push({ name: about.from, color: props.laneColor() });
    // Its state before its title, as its tab's legend names it: `merged · Retry failed payments`.
    const title = about?.title && about.state ? `${about.state} · ${about.title}` : about?.title;
    return { line, title };
  };

  const hoverAbout = (badge: RowBadge, target: Renderable | null) => {
    const preview = badge.preview;
    if (!target) {
      hoverTip(null);
      if (preview) actions.setHoveredMergePreview(null);
      return;
    }
    hoverTip(
      target,
      { titled: [titledOf(badge)], hint: hintOf(badge.open) },
      preview ? () => actions.setHoveredMergePreview(null) : undefined,
    );
    if (preview) actions.setHoveredMergePreview(preview);
  };

  const hoverHidden = (group: BadgeGroup) => (target: Renderable | null) => {
    const hidden = props.layout().hidden[group];
    // One alone is as its own badge: what it stands for, and its merge previewed.
    const only = hidden.length === 1 ? hidden[0] : undefined;
    if (only && (only.about || only.preview)) hoverAbout(only, target);
    else if (hidden.length > 0 && hidden.every(badge => badge.about))
      hoverTip(target, { titled: hidden.map(titledOf), hint: hintOf(hiddenOpens(group)) });
    else
      tipOf(
        () => hidden,
        () => hiddenOpens(group),
      )(target);
  };
  const hiddenOpens = (group: BadgeGroup): RefOpens | undefined => {
    const hidden = props.layout().hidden[group];
    const [first] = hidden.flatMap(badge => (badge.open ? [badge.open] : []));
    if (!first) return undefined;
    const alike = hidden.every(badge => badge.open?.tab === first.tab && badge.open?.entry === first.entry);
    return alike ? first : { tab: first.tab };
  };

  const ShownBadge = (badgeProps: { badge: RowBadge }) => {
    const badge = () => badgeProps.badge;
    return (
      <Badge
        name={badge().name}
        color={colorOf(badge())}
        dimmed={dimmedOf(badge())}
        maxLength={badge().whole ? cellWidth(badge().name) : props.layout().maxLength}
        noShrink
        mouseEnabled={props.mouseEnabled}
        opens={!!badge().open}
        onClick={badge().open ? () => props.onPoint(badge().open as RefOpens) : undefined}
        onHover={
          badge().about || badge().preview
            ? target => hoverAbout(badge(), target)
            : isCut(badge())
              ? tipOf(
                  () => [badge()],
                  () => badge().open,
                )
              : badge().open
                ? hintTip(badge().open)
                : undefined
        }
      />
    );
  };

  const group = (name: BadgeGroup) => (
    <>
      <For each={props.layout().shown.filter(badge => badgeGroup(badge) === name)}>
        {badge => <ShownBadge badge={badge} />}
      </For>
      <Show when={props.layout().hidden[name].length > 0}>
        <Badge
          name={`+${props.layout().hidden[name].length}`}
          color={name === "provider" ? providerColor() : props.laneColor()}
          dimmed={name === "stash" || props.dimmed()}
          noShrink
          mouseEnabled={props.mouseEnabled}
          opens={!!hiddenOpens(name)}
          onClick={hiddenOpens(name) ? () => props.onPoint(hiddenOpens(name) as RefOpens) : undefined}
          onHover={hoverHidden(name)}
        />
      </Show>
    </>
  );

  return (
    <box flexDirection="row" flexShrink={0} gap={1} paddingRight={1}>
      {group("ref")}
      {group("stash")}
      {group("provider")}
    </box>
  );
}
