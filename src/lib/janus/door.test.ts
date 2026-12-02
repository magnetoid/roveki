import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE DOOR ITSELF: ONLY JANUS'S KEY OPENS IT, AND WHAT COMES THROUGH IS THE
 * REGISTRY.
 *
 * The staff MCP door had no test at all — its auth and its tools lived in a
 * route nothing exercised. This one is called here the way Janus calls it: a
 * real JSON-RPC request to the route handler, with and without the key.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let route: typeof import("@/app/api/janus/mcp/[transport]/route");
let key: typeof import("./key");
let settings: typeof import("@/lib/settings");
let identity: typeof import("./identity");
let registry: typeof import("./tools");

const URL = "http://localhost/api/janus/mcp/mcp";
const realSetInterval = globalThis.setInterval;

async function rpc(bearer: string | null, method: string, params: unknown = {}) {
  const res = await route.POST(
    new Request(URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  // Streamable HTTP may answer as JSON or as a one-event SSE stream.
  const data = text.split("\n").find((l) => l.startsWith("data: "));
  let json: { result?: Record<string, unknown>; error?: unknown } | null = null;
  try {
    json = JSON.parse(data ? data.slice(6) : text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

before(async () => {
  ({ pg } = await installTestDb());
  // mcp-handler starts a housekeeping setInterval when a handler is created and
  // never clears it, which would keep this test process alive after the last
  // test. In the server that timer is wanted; here it is unref'd so the process
  // can exit. The route builds its handler on the first request (one per store
  // state), not at import, so the patch stays in place until `after`.
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
    const handle = realSetInterval(...args);
    handle.unref?.();
    return handle;
  }) as typeof setInterval;
  route = await import("@/app/api/janus/mcp/[transport]/route");
  key = await import("./key");
  settings = await import("@/lib/settings");
  identity = await import("./identity");
  registry = await import("./tools");
});
after(async () => {
  globalThis.setInterval = realSetInterval;
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
  identity.__resetJanusUserCache();
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name) VALUES ('ana@example.com', 'ana@example.com', 'Ana')`);
});

test("without Janus's key the door stays shut", async () => {
  const good = await key.generateJanusKey();
  // A staff workspace key and a personal key, both valid at the OTHER door.
  await settings.mergeCredentials({ mcpApiKey: "workspace-key-123" });
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active, mcp_key)
     VALUES (11, 'admin@x.com', 'admin@x.com', 'x', 'Ada', 'admin', true, 'mcp_${"a".repeat(48)}')`,
  );
  // One character off the real key. Flipped, not replaced by a fixed character:
  // a fixed one is the real key again one time in sixteen.
  const oneOff = good.slice(0, -1) + (good.endsWith("0") ? "1" : "0");
  for (const bearer of [null, "", "nope", "workspace-key-123", `mcp_${"a".repeat(48)}`, oneOff]) {
    const r = await rpc(bearer, "tools/list");
    assert.equal(r.status, 401, `the door opened for ${JSON.stringify(bearer)}`);
  }
  assert.equal((await pg.query(`select 1 from agent_activity`)).rows.length, 0);
});

test("with the key, Janus sees exactly the registry, with risky tools marked", async () => {
  const good = await key.generateJanusKey();
  const r = await rpc(good, "tools/list");
  assert.equal(r.status, 200, r.text.slice(0, 300));
  const tools = r.json?.result?.tools as { name: string; description: string; inputSchema: { properties: Record<string, unknown> }; annotations: { destructiveHint?: boolean; readOnlyHint?: boolean } }[];
  assert.deepEqual(tools.map((t) => t.name).sort(), registry.TOOLS.map((t) => t.name).sort());
  const send = tools.find((t) => t.name === "send_message");
  assert.match(send?.description ?? "", /NEEDS APPROVAL/);
  assert.ok(send && "reason" in send.inputSchema.properties, "a risky tool must accept Janus's reason");
  assert.equal(send?.annotations.destructiveHint, true);
  const note = tools.find((t) => t.name === "create_note");
  assert.ok(note && !("reason" in note.inputSchema.properties));
  assert.equal(tools.find((t) => t.name === "get_customer")?.annotations.readOnlyHint, true);
});

test("a call through the door writes as Janus, and a risky one only asks", async () => {
  const good = await key.generateJanusKey();
  const wrote = await rpc(good, "tools/call", { name: "create_note", arguments: { customerKey: "ana@example.com", body: "Through the door." } });
  assert.equal(wrote.status, 200, wrote.text.slice(0, 300));
  assert.notEqual((wrote.json?.result as { isError?: boolean })?.isError, true);
  const janusId = await identity.ensureJanusUser();
  assert.equal((await pg.query<{ author_id: number }>(`select author_id from notes`)).rows[0].author_id, janusId);

  const asked = await rpc(good, "tools/call", { name: "send_message", arguments: { customerKey: "ana@example.com", channel: "email", body: "Hi", reason: "Testing." } });
  const result = asked.json?.result as { isError?: boolean; content: { text: string }[] };
  assert.notEqual(result.isError, true, "pending approval must not look like an error to Janus");
  assert.equal(JSON.parse(result.content[0].text).status, "pending_approval");
  assert.equal((await pg.query(`select 1 from messages`)).rows.length, 0);
  assert.equal((await pg.query(`select 1 from agent_proposals where status = 'pending'`)).rows.length, 1);
  assert.equal((await key.janusKeyStatus()).lastUsedAt != null, true, "using the key should stamp when it was last used");
});

test("a badly formed call is an ordinary refusal, and it is logged", async () => {
  // Janus stops calling a server for a minute after three ERROR results in a
  // row. A model that sends limit: 500, a wrong type or an unknown tool name is
  // making an ordinary mistake — three of those must not shut Roveki's tools.
  const good = await key.generateJanusKey();
  const calls: [string, Record<string, unknown>][] = [
    ["list_tasks", { limit: 500 }],
    ["create_note", { customerKey: 42, body: "x" }],
    ["create_note", { customerKey: "ana@example.com", body: "x", surprise: true }],
    ["no_such_tool", {}],
  ];
  for (const [name, args] of calls) {
    const r = await rpc(good, "tools/call", { name, arguments: args });
    assert.equal(r.status, 200, `${name}: ${r.text.slice(0, 200)}`);
    const result = r.json?.result as { isError?: boolean; content: { text: string }[] } | undefined;
    assert.ok(result, `${name}: the door answered with a protocol error instead of a result — ${r.text.slice(0, 200)}`);
    assert.notEqual(result.isError, true, `${name}: a mistake came back as an error`);
    assert.equal(JSON.parse(result.content[0].text).refused, true, `${name}: not refused`);
  }
  assert.equal((await pg.query(`select 1 from notes`)).rows.length, 0, "a call with an unknown argument was run");
  const logged = (await pg.query<{ tool: string; outcome: string }>(`select tool, outcome from agent_activity order by id`)).rows;
  assert.deepEqual(logged.map((l) => l.outcome), ["refused", "refused", "refused", "refused"], "a refused call left no trace");
});

// Last on purpose: the key-used stamp is throttled per process, and the test above asserts it.
test("with the store off, the door does not list the order tools and refuses a call to one", async () => {
  const good = await key.generateJanusKey();
  await settings.setPluginEnabled("store", false);
  try {
    const listed = await rpc(good, "tools/list");
    const names = (listed.json?.result?.tools as { name: string }[]).map((t) => t.name);
    assert.ok(!names.includes("list_orders"), "list_orders must not be offered");
    assert.ok(names.includes("get_customer"));
    const called = await rpc(good, "tools/call", { name: "list_orders", arguments: {} });
    assert.match(called.text, /no tool called/i);
  } finally {
    await settings.setPluginEnabled("store", true);
  }
  const back = await rpc(good, "tools/list");
  assert.ok((back.json?.result?.tools as { name: string }[]).some((t) => t.name === "list_orders"), "back on, the tool is offered again");
});
