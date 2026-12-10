import { For, Show } from "solid-js";
import type { Commit, GraphRow } from "../../core/git/types";
import { BADGE_NAME_MAX } from "../constants";
import { useAppState } from "../context/state";
import { useT } from "../hooks/use-t";
import { cellWidth } from "../utils/terminal-text";
import Badge from "./badge";
import { BADGE_PADDING } from "./detail-types";
import { useBadgeTip } from "./hover-tip";

export function DetailRefs(
  props: Readonly<{
    commit: Commit;
    row: GraphRow;
    panelWidth: number;
    getTagForHash: (hash: string) => string | null;
  }>,
) {
  const { state } = useAppState();
  const t = useT();
  const hoverBadges = useBadgeTip();
  const nameMax = () => Math.min(BADGE_NAME_MAX, props.panelWidth - BADGE_PADDING);
  const RefBadge = (badgeProps: { name: string; dimmed?: boolean }) => (
    <Badge
      name={badgeProps.name}
      colorIndex={nodeColorIndex()}
      dimmed={badgeProps.dimmed}
      maxLength={nameMax()}
      onHover={
        cellWidth(badgeProps.name) > nameMax()
          ? hoverBadges(() => [{ name: badgeProps.name, colorIndex: nodeColorIndex(), dimmed: badgeProps.dimmed }])
          : undefined
      }
    />
  );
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
    </>
  );
}
