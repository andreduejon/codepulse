import { For, Show } from "solid-js";
import type { Commit, GraphRow } from "../../core/git/types";
import { useAppState } from "../context/state";
import { useT } from "../hooks/use-t";
import { cellWidth } from "../utils/terminal-text";
import Badge from "./badge";
import { BADGE_NAME_MAX, BadgeTooltip, createBadgeTip } from "./badge-tooltip";
import { BADGE_PADDING } from "./detail-types";

/**
 * Branch and Tags sections of the Info tab: every ref badge in the commit's lane colour, with upstream tracking. As in
 * the graph, a long name is cut, whole in a tooltip.
 */
export function DetailRefs(
  props: Readonly<{
    commit: Commit;
    row: GraphRow;
    /** Usable panel width; badges clip to it. */
    panelWidth: number;
    getTagForHash: (hash: string) => string | null;
    /** Off behind a dialog: no tooltips. */
    mouseEnabled?: boolean;
  }>,
) {
  const { state } = useAppState();
  const t = useT();
  /** A cut badge's whole name, in a tooltip. */
  const refTip = createBadgeTip();
  /** A badge's longest name: the graph's, or less when the panel is narrower. */
  const nameMax = () => Math.min(BADGE_NAME_MAX, props.panelWidth - BADGE_PADDING);
  /** A ref badge in the commit's lane color, cut at nameMax; a cut one shows its whole name under the mouse. */
  const RefBadge = (badgeProps: { name: string; dimmed?: boolean }) => (
    <Badge
      name={badgeProps.name}
      colorIndex={nodeColorIndex()}
      dimmed={badgeProps.dimmed}
      maxLength={nameMax()}
      onHover={
        cellWidth(badgeProps.name) > nameMax()
          ? refTip.hover(() => [{ name: badgeProps.name, colorIndex: nodeColorIndex(), dimmed: badgeProps.dimmed }])
          : undefined
      }
    />
  );
  /** Locals first, remotes after. */
  const sortedBranchRefs = () => [
    ...branchRefs().filter(r => r.type !== "remote"),
    ...branchRefs().filter(r => r.type === "remote"),
  ];
  const isMuted = (ref: { type: string }) => ref.type === "stash" || ref.type === "uncommitted";

  // Split refs into branches (branch/remote/head) and tags
  const branchRefs = () => props.commit.refs.filter(r => r.type !== "tag");
  const tagRefs = () => props.commit.refs.filter(r => r.type === "tag");

  // The node color index for this commit's lane
  const nodeColorIndex = () => props.row.nodeColor ?? 0;

  // For non-tip commits: find the remote counterpart of branchName
  const remoteName = () => {
    const bn = props.row.branchName;
    if (!bn) return null;
    const remote = state.branches().find(b => b.isRemote && b.name.endsWith(`/${bn}`));
    return remote?.name ?? null;
  };

  /**
   * Look up upstream tracking info for a local branch name.
   * Returns null when the branch has no upstream configured.
   */
  const branchTracking = (name: string) => {
    const b = state.branches().find(br => !br.isRemote && br.name === name);
    if (!b?.upstream) return null;
    return { upstream: b.upstream, ahead: b.ahead ?? 0, behind: b.behind ?? 0 };
  };

  return (
    <>
      {/* ── Branch ── */}
      <text fg={t().accent} wrapMode="none">
        <strong>Branch</strong>
      </text>
      <box flexDirection="column">
        <Show
          when={branchRefs().length > 0}
          fallback={
            <Show
              when={props.row.branchName !== ""}
              fallback={(() => {
                const tag = props.getTagForHash(props.commit.hash);
                return tag ? <RefBadge name={tag} /> : <Badge name="deleted" colorIndex={0} dimmed />;
              })()}
            >
              {/* Graph-inferred branch: local badge, optional remote badge, right-aligned tracking */}
              <box flexDirection="row" width="100%">
                <RefBadge name={props.row.branchName} />
                {(() => {
                  const tr = branchTracking(props.row.branchName);
                  if (!tr) {
                    // No tracking — show remote badge if present
                    const rn = remoteName();
                    return rn ? <RefBadge name={rn} /> : null;
                  }
                  return (
                    <>
                      <box flexGrow={1} />
                      <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                        {`↑${tr.ahead} ↓${tr.behind}`}
                      </text>
                    </>
                  );
                })()}
              </box>
            </Show>
          }
        >
          <For each={sortedBranchRefs()}>
            {ref => {
              const tr = ref.type === "branch" ? branchTracking(ref.name) : null;
              return (
                <box flexDirection="row" width="100%">
                  <RefBadge name={ref.name} dimmed={isMuted(ref)} />
                  {tr ? (
                    <>
                      <box flexGrow={1} />
                      <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                        {`↑${tr.ahead} ↓${tr.behind}`}
                      </text>
                    </>
                  ) : null}
                </box>
              );
            }}
          </For>
        </Show>
      </box>
      <box height={1} />

      {/* ── Tags ── */}
      <Show when={tagRefs().length > 0}>
        <text fg={t().accent} wrapMode="none">
          <strong>Tags</strong>
        </text>
        <box flexDirection="row" flexWrap="wrap" gap={1}>
          <For each={tagRefs()}>{ref => <RefBadge name={ref.name} />}</For>
        </box>
        <box height={1} />
      </Show>
      <BadgeTooltip tip={refTip.tip()} mouseEnabled={() => props.mouseEnabled} />
    </>
  );
}
