/**
 * Menu → Repository → Preferences → Tall blocks: a commit that starts several branches draws its block on each
 * of their rows. The app provides the open repository's, so a change draws at once; a graph rendered on its own (a
 * test) draws one block.
 */
import { type Accessor, createContext, useContext } from "solid-js";

const ONE_BLOCK: Accessor<boolean> = () => false;

export const TallCommitBlocksContext = createContext<Accessor<boolean> | undefined>(undefined);

export const useTallCommitBlocks = (): Accessor<boolean> => useContext(TallCommitBlocksContext) ?? ONE_BLOCK;
