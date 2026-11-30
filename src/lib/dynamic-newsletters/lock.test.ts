import { test } from "node:test";
import assert from "node:assert/strict";
import { lockBooksSection } from "./lock";

/**
 * The books section is rebuilt from tokens on save, so nothing inside it may
 * be edited on the canvas (the edit would be dropped from what is sent), and
 * it may not be copied (a copy would send the same 3 books to everyone).
 */

class Node {
  props: Record<string, unknown> = {};
  constructor(private kids: Node[] = []) {}
  set(p: Record<string, unknown>) {
    Object.assign(this.props, p);
  }
  components() {
    return this.kids;
  }
}

test("the section can't be copied, styled or dropped into, but can still be moved and deleted", () => {
  const section = new Node([new Node()]);
  lockBooksSection(section);
  assert.equal(section.props.copyable, false);
  assert.equal(section.props.stylable, false);
  assert.equal(section.props.droppable, false);
  assert.equal(section.props.removable, undefined);
  assert.equal(section.props.draggable, undefined);
});

test("everything inside the section, at any depth, is read-only", () => {
  const text = new Node();
  const button = new Node();
  const column = new Node([text, button]);
  lockBooksSection(new Node([column]));
  for (const n of [column, text, button]) {
    assert.deepEqual(
      [n.props.editable, n.props.stylable, n.props.removable, n.props.draggable, n.props.copyable, n.props.traits],
      [false, false, false, false, false, []],
    );
  }
});
