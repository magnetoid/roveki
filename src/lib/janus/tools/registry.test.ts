import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { TOOLS, findTool } from "./index";

/**
 * A TOOL'S RISK IS A DECISION, AND DECISIONS SHOULD SHOW UP IN REVIEW.
 *
 * Whether Janus may delete, send or change many records without a person is
 * settled by one word on each tool. Moving a tool from `risky` to `write` is a
 * one-word diff that hands Janus a power the owner chose to keep behind a
 * click — so the risky tools are listed here by name, and the naming rule
 * below makes the obvious verbs carry their class. Reclassifying one means
 * editing this file, which is the point.
 */

const RISKY = ["bulk_add_tag", "delete_note", "delete_task", "send_message"];

test("every tool is fully described", () => {
  const names = TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, "two tools share a name");
  for (const t of TOOLS) {
    assert.match(t.name, /^[a-z][a-z0-9_]*$/, `${t.name}: tool names are snake_case`);
    assert.ok(t.title.length >= 4, `${t.name}: needs a title`);
    assert.ok(t.description.length >= 30, `${t.name}: the description is what Janus chooses by — say what it does and when`);
    assert.ok(["read", "write", "risky"].includes(t.risk), `${t.name}: unknown risk "${t.risk}"`);
    assert.equal(findTool(t.name), t);
  }
});

test("every tool's example fits its own input, and summarises to a sentence", () => {
  for (const t of TOOLS) {
    const parsed = z.object(t.input).strict().safeParse(t.example);
    assert.ok(parsed.success, `${t.name}: its example does not fit its input`);
    const summary = t.summarize(parsed.data);
    assert.ok(typeof summary === "string" && summary.length >= 8, `${t.name}: summarize() must say what the call does`);
    assert.ok(!/undefined|\[object/.test(summary), `${t.name}: summarize() leaked a missing value: "${summary}"`);
  }
});

test("the risky tools are exactly the ones named here", () => {
  assert.deepEqual(TOOLS.filter((t) => t.risk === "risky").map((t) => t.name).sort(), RISKY);
});

test("the tools that change things without approval are exactly the ones named here", () => {
  // The risky list alone is not enough: a NEW tool declared "write" that should
  // have been risky passes the naming rule unless its verb happens to be on it.
  // complete_task and the two tag tools were each wider than they looked. So
  // the write set is pinned by name too — adding one means editing this line,
  // in review, having thought about what the app does downstream of it.
  assert.deepEqual(TOOLS.filter((t) => t.risk === "write").map((t) => t.name).sort(), ["add_tag", "complete_task", "create_note", "create_task", "remove_tag"]);
});

test("a tool's verb matches its risk", () => {
  for (const t of TOOLS) {
    if (/^(delete|send|bulk|merge|publish|schedule)_/.test(t.name)) {
      assert.equal(t.risk, "risky", `${t.name}: deleting, sending, bulk changes, merging and publishing need a person`);
    }
    if (/^(list|get|search|find|read|overview)_/.test(t.name)) {
      assert.equal(t.risk, "read", `${t.name}: named like a read but declared ${t.risk}`);
    }
  }
});

test("Janus can see what it asked for, and read the guides", () => {
  for (const name of ["list_my_proposals", "find_guides", "read_guide", "get_customer", "get_conversation"]) {
    assert.ok(findTool(name), `missing tool: ${name}`);
  }
});
