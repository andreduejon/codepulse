import { useT } from "../hooks/use-t";

/** After a copy: it says so, for a moment. */
export function CopiedBadge(props: Readonly<{ selectable?: boolean }>) {
  const t = useT();
  return (
    <text selectable={props.selectable} flexShrink={0} bg={t().primary} fg={t().background} wrapMode="none">
      {" ✓ copied "}
    </text>
  );
}

/** After a copy that failed (a log or the clipboard): it says so, for as long as `✓ copied` would show. */
export function NotCopiedBadge(props: Readonly<{ selectable?: boolean }>) {
  const t = useT();
  return (
    <text selectable={props.selectable} flexShrink={0} bg={t().error} fg={t().background} wrapMode="none">
      {" ✗ not copied "}
    </text>
  );
}
