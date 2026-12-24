// A tree by keyboard, for rows kept as a flat list with a level each: where a key leads from the row that has the
// focus. Nothing here knows the page: the view gives the rows it shows (only those that can take the focus) and does
// what the answer says. Kept free of the app's types so that it can move to the shared kit unchanged.

export interface TreeNode {
  /** Depth of the row, 1 for a root. */
  level: number;
  /** Whether the row has children to show. */
  expandable: boolean;
  /** Whether those children are shown. */
  expanded: boolean;
  /** The text a typed letter is matched against. */
  label: string;
}

export type TreeMove = { focus: number } | { open: number } | { close: number };

/** The row above `at` that `at` hangs under, or null for a root. */
export function parentOf(nodes: readonly TreeNode[], at: number): number | null {
  const level = nodes[at]?.level;
  if (level === undefined) return null;
  for (let i = at - 1; i >= 0; i -= 1) {
    if ((nodes[i]?.level ?? level) < level) return i;
  }
  return null;
}

/**
 * What `key` does on row `at`: move the focus, open or close the row, or nothing (null), which leaves the key to the
 * page. Right opens a closed row and goes to the first child of an open one; Left closes an open row and goes to the
 * parent of any other; Down and Up go to the next and the previous row that is shown; Home and End to the first and
 * the last.
 */
export function treeMove(nodes: readonly TreeNode[], at: number, key: string): TreeMove | null {
  const node = nodes[at];
  if (!node) return null;
  const last = nodes.length - 1;
  switch (key) {
    case 'ArrowDown':
      return at < last ? { focus: at + 1 } : null;
    case 'ArrowUp':
      return at > 0 ? { focus: at - 1 } : null;
    case 'Home':
      return at === 0 ? null : { focus: 0 };
    case 'End':
      return at === last ? null : { focus: last };
    case 'ArrowRight': {
      if (!node.expandable) return null;
      if (!node.expanded) return { open: at };
      const child = nodes[at + 1];
      return child && child.level > node.level ? { focus: at + 1 } : null;
    }
    case 'ArrowLeft': {
      if (node.expandable && node.expanded) return { close: at };
      const parent = parentOf(nodes, at);
      return parent === null ? null : { focus: parent };
    }
    default:
      return null;
  }
}

/**
 * The row a typed text leads to: the next one after `at` whose label starts with it, going round; with one letter typed
 * again and again, the rows that start with it in turn. Null when no row matches.
 */
export function typeAhead(nodes: readonly TreeNode[], at: number, typed: string): number | null {
  const wanted = typed.toLocaleLowerCase();
  if (wanted === '') return null;
  // One letter, also typed again and again, moves on from the row; a longer text may stay on the row it already found.
  const letters = [...wanted];
  const same = letters.every((c) => c === letters[0]);
  const text = same ? (letters[0] ?? wanted) : wanted;
  const from = same ? 1 : 0;
  for (let step = from; step < nodes.length + from; step += 1) {
    const i = (at + step) % nodes.length;
    if ((nodes[i]?.label ?? '').trimStart().toLocaleLowerCase().startsWith(text)) return i;
  }
  return null;
}

/** How long typed letters count as one text. */
export const TYPE_AHEAD_MS = 600;

/** Whether a key press is a letter to search by: one printable character, no modifier that makes it a command. */
export function isTyped(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  return [...event.key].length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
}
