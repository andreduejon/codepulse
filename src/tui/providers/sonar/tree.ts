/**
 * A tree as Sonar's tabs draw it, the way the other tabs do: a top node with no branch (`▾ main`), each child under it
 * with its branch (`├─ `, `└─ `) and the lines of the levels above (`│  `). A node with children is open or closed
 * (`▾`, `▸`); without, a leaf. With `branchedTop`, the top nodes have a branch too, under a summary row above them, as
 * a CI tab's builds.
 */

export interface TreeNode<T> {
  key: string;
  value: T;
  children?: readonly TreeNode<T>[];
  open?: boolean;
}

export interface TreeRow<T> {
  key: string;
  value: T;
  /**
   * What goes before its marker: the branches of its level and the ones above (`│  ├─ `); at the top, empty unless
   * `branchedTop`.
   */
  prefix: string;
  open: boolean | null;
  depth: number;
}

export function treeRows<T>(
  nodes: readonly TreeNode<T>[],
  toggled: ReadonlySet<string>,
  /** The top nodes on branches too (`├─ ▾ shop · main`), as a CI tab's builds under its summary row. */
  options: { branchedTop?: boolean } = {},
): TreeRow<T>[] {
  const rows: TreeRow<T>[] = [];
  const walk = (list: readonly TreeNode<T>[], lines: string, depth: number) => {
    list.forEach((node, index) => {
      const last = index === list.length - 1;
      const hasChildren = (node.children?.length ?? 0) > 0;
      const open = hasChildren ? (node.open ?? false) !== toggled.has(node.key) : null;
      rows.push({
        key: node.key,
        value: node.value,
        prefix: depth === 0 ? "" : `${lines}${last ? "└─ " : "├─ "}`,
        open,
        depth,
      });
      if (open && node.children) walk(node.children, depth === 0 ? "" : `${lines}${last ? "   " : "│  "}`, depth + 1);
    });
  };
  walk(nodes, "", options.branchedTop ? 1 : 0);
  return rows;
}

export const treeMarker = (row: Pick<TreeRow<unknown>, "open" | "depth">) =>
  row.open === true ? "▾ " : row.open === false ? "▸ " : row.depth === 0 ? "· " : "";
