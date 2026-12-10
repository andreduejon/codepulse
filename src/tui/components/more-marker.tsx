import { MORE_WIDTH } from "../hooks/use-scroll-more";
import { useT } from "../hooks/use-t";

/**
 * Which way a list has more than it shows (`↑  more`, `↓  more`, `↑↓ more`), muted, at the left of the row below it:
 * its width fixed, so what follows it never moves, and empty when the list all shows.
 */
export default function MoreMarker(props: Readonly<{ text: string }>) {
  const t = useT();
  return (
    <text flexShrink={0} wrapMode="none" width={MORE_WIDTH} fg={t().foregroundMuted}>
      {props.text}
    </text>
  );
}
