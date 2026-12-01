/**
 * Locking the books section on the designer canvas. Pure and client-safe:
 * typed against the two GrapesJS Component methods it uses, so it needs no
 * grapesjs import and is testable without an editor.
 *
 * On save the section is replaced by the same grid built from {book_N_*}
 * tokens (books.ts), so an edit made inside it on the canvas would be in the
 * preview but not in what is sent; and a copy of it would send the author's
 * first 3 picks to everyone, owners included. Locking makes both impossible.
 * Everything stays selectable, so a click inside still opens the books rail.
 */
export interface LockableComponent {
  set(props: Record<string, unknown>): unknown;
  get(key: string): unknown;
  components(): { forEach(fn: (c: LockableComponent) => void): void };
}

/** The section itself: still movable and deletable (that is how the block is removed). */
const SECTION_LOCK = { copyable: false, stylable: false, droppable: false };

/** Everything inside it. `traits: []` empties the Settings tab (button link, image src). */
const CHILD_LOCK = {
  editable: false,
  stylable: false,
  removable: false,
  draggable: false,
  droppable: false,
  copyable: false,
  traits: [],
};

/**
 * GrapesJS builds a component's toolbar when it is created, from the flags it
 * had then, so locking afterwards leaves buttons that do nothing. Drop them;
 * the select-parent arrow (an object command) always stays.
 */
function dropToolbarButtons(node: LockableComponent, commands: string[]): void {
  const toolbar = node.get("toolbar");
  if (!Array.isArray(toolbar)) return;
  node.set({
    toolbar: toolbar.filter((t: { command?: unknown }) => typeof t?.command !== "string" || !commands.includes(t.command)),
  });
}

export function lockBooksSection(section: LockableComponent): void {
  section.set({ ...SECTION_LOCK });
  dropToolbarButtons(section, ["tlb-clone"]);
  const lockChildren = (node: LockableComponent) =>
    node.components().forEach((child) => {
      child.set({ ...CHILD_LOCK, traits: [] });
      dropToolbarButtons(child, ["tlb-clone", "tlb-delete", "tlb-move"]);
      lockChildren(child);
    });
  lockChildren(section);
}
