// → src/components/users/mcp-connect.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConnect } from "@/lib/mcp/client-config";

/**
 * The "connect your AI client" snippets must embed the exact endpoint + bearer
 * token so a paste/one-click actually authenticates. These are pure string
 * builders, so we can pin every client's format deterministically.
 */

const URL = "https://crm.example.com/api/mcp/mcp";
const TOKEN = "mcp_deadbeef0123456789";

test("Claude Code CLI carries the http transport, url and bearer header", () => {
  const { claudeCode } = buildConnect(URL, TOKEN);
  assert.match(claudeCode, /^claude mcp add --transport http /);
  assert.ok(claudeCode.includes(URL), "includes the endpoint URL");
  assert.ok(claudeCode.includes(`Authorization: Bearer ${TOKEN}`), "includes the bearer header");
});

test("Claude Desktop config is valid JSON bridging the remote server via mcp-remote", () => {
  const { claudeDesktop } = buildConnect(URL, TOKEN);
  const parsed = JSON.parse(claudeDesktop) as {
    mcpServers: Record<string, { command: string; args: string[] }>;
  };
  const server = parsed.mcpServers["derma-crm"];
  assert.ok(server, "registers a derma-crm server");
  assert.equal(server.command, "npx");
  assert.ok(server.args.includes("mcp-remote"), "uses the mcp-remote bridge");
  assert.ok(server.args.includes(URL), "points at the endpoint");
  assert.ok(server.args.includes(`Authorization: Bearer ${TOKEN}`), "passes the bearer header");
});

test("Cursor deep link base64-encodes a url+headers config (no local command)", () => {
  const { cursor } = buildConnect(URL, TOKEN);
  assert.match(cursor, /^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=derma-crm&config=/);
  const b64 = cursor.split("config=")[1];
  const cfg = JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as {
    url: string;
    headers: Record<string, string>;
    command?: string;
  };
  assert.equal(cfg.url, URL);
  assert.equal(cfg.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(cfg.command, undefined, "no command → no arbitrary-exec surface in the deep link");
});

test("VS Code deep link URL-encodes an http server config with the bearer header", () => {
  const { vscode } = buildConnect(URL, TOKEN);
  assert.match(vscode, /^vscode:mcp\/install\?/);
  const json = decodeURIComponent(vscode.split("?")[1]);
  const cfg = JSON.parse(json) as { name: string; type: string; url: string; headers: Record<string, string> };
  assert.equal(cfg.type, "http");
  assert.equal(cfg.url, URL);
  assert.equal(cfg.headers.Authorization, `Bearer ${TOKEN}`);
});
