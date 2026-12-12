/** How wide the graph and its columns are, for the header and the rows alike. */

import { createMemo } from "solid-js";
import { hasGraphColumns } from "../constants";
import { useAppState } from "../context/state";
import { budgetedColumnWidths, graphDimensions } from "../graph/column-budget";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { useGraphColumns } from "../providers/graph-columns-context";

/**
 * The graph's geometry, one owner for the header and the rows: its own width (a previewed merge's line takes one more
 * column only when every column is taken, never to scroll sideways for) and the two columns' widths from the budget.
 */
export function useGraphGeometry() {
  const { state } = useAppState();
  const providerColumns = useGraphColumns();
  const terminal = useTerminalDimensions();
  const dimensions = () =>
    graphDimensions(state.maxGraphColumns() + (state.mergePreviewSpan()?.extra ? 1 : 0), state.graphLaneLimit());
  const graphWidth = () => dimensions().graphWidth;
  const columnWidths = createMemo(
    () =>
      budgetedColumnWidths(
        providerColumns(),
        state.graphBadges(),
        terminal().width,
        graphWidth(),
        !hasGraphColumns(terminal().width),
      ),
    undefined,
    { equals: (a, b) => a.first === b.first && a.second === b.second },
  );
  return { viewportActive: () => dimensions().viewportActive, graphWidth, columnWidths, providerColumns };
}
