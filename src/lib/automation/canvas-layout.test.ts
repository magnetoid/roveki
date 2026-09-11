import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { autoLayout } from "./canvas-layout";
import type { FlowNode } from "@/components/automation/nodes";
import type { Edge } from "@xyflow/react";

// autoLayout only reads node ids + edge source/target, so minimal stubs suffice.
const node = (id: string): FlowNode =>
  ({ id, type: "wait", position: { x: 0, y: 0 }, data: { step: {} } }) as unknown as FlowNode;
const edge = (source: string, target: string): Edge => ({ id: `${source}-${target}`, source, target });

describe("autoLayout", () => {
  it("stacks a linear chain top-down, one level (200px) per depth", () => {
    const pos = autoLayout([node("a"), node("b"), node("c")], [edge("a", "b"), edge("b", "c")]);
    assert.equal(pos.get("a")!.y, 0);
    assert.equal(pos.get("b")!.y, 200);
    assert.equal(pos.get("c")!.y, 400);
    // single node per level → all vertically aligned on the same x
    assert.equal(pos.get("a")!.x, pos.get("b")!.x);
    assert.equal(pos.get("b")!.x, pos.get("c")!.x);
  });

  it("spreads siblings apart within the same level", () => {
    const pos = autoLayout([node("root"), node("l"), node("r")], [edge("root", "l"), edge("root", "r")]);
    assert.equal(pos.get("l")!.y, 200);
    assert.equal(pos.get("r")!.y, 200);
    assert.notEqual(pos.get("l")!.x, pos.get("r")!.x);
    // Siblings must clear the 336px card width, or two nodes on one level overlap.
    assert.ok(Math.abs(pos.get("l")!.x - pos.get("r")!.x) >= 336);
  });

  it("uses longest-path depth so a node never sits above its parent", () => {
    // a→b→d and a→d: d must land below b (depth 2), not depth 1.
    const pos = autoLayout(
      [node("a"), node("b"), node("d")],
      [edge("a", "b"), edge("b", "d"), edge("a", "d")],
    );
    assert.equal(pos.get("d")!.y, 400);
  });

  it("snaps x positions to the 8px grid", () => {
    const pos = autoLayout([node("root"), node("l"), node("r")], [edge("root", "l"), edge("root", "r")]);
    for (const id of ["l", "r"]) assert.ok(pos.get(id)!.x % 8 === 0);
  });
});
