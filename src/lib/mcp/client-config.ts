/**
 * Ready-to-use MCP client connection snippets, built from a user's endpoint URL
 * and a freshly-minted bearer token. Pure string builders (no DB, no React) so
 * both the Account UI and its tests can use them. The token is embedded verbatim,
 * so callers must only invoke this with a token that's already on screen (never
 * re-fetch it to build these).
 */

/** The name AI clients will show for this connection. */
export const MCP_SERVER_NAME = "derma-crm";

export interface McpConnectSnippets {
  /** `claude mcp add …` one-liner for Claude Code. */
  claudeCode: string;
  /** `mcpServers` JSON for Claude Desktop / any stdio client (via mcp-remote). */
  claudeDesktop: string;
  /** Cursor one-click install deep link (base64 url+headers config). */
  cursor: string;
  /** VS Code one-click install deep link (URL-encoded http server config). */
  vscode: string;
}

/** base64 that works in both the browser (btoa) and Node (Buffer) test envs. */
function b64(s: string): string {
  if (typeof btoa === "function") return btoa(s);
  return Buffer.from(s, "utf8").toString("base64");
}

export function buildConnect(url: string, token: string): McpConnectSnippets {
  const bearer = `Bearer ${token}`;
  const header = `Authorization: ${bearer}`;
  // Claude Code CLI — native streamable-HTTP transport with a bearer header.
  const claudeCode = `claude mcp add --transport http ${MCP_SERVER_NAME} ${url} --header "${header}"`;
  // Claude Desktop / any stdio-only client, bridged to the remote server with mcp-remote.
  const claudeDesktop = JSON.stringify(
    { mcpServers: { [MCP_SERVER_NAME]: { command: "npx", args: ["-y", "mcp-remote", url, "--header", header] } } },
    null,
    2,
  );
  // One-click deep links use the remote URL+headers config (no local command → no
  // arbitrary-exec surface), base64 for Cursor and URL-encoded JSON for VS Code.
  const cursorCfg = { url, headers: { Authorization: bearer } };
  const cursor = `cursor://anysphere.cursor-deeplink/mcp/install?name=${MCP_SERVER_NAME}&config=${b64(JSON.stringify(cursorCfg))}`;
  const vscodeCfg = { name: MCP_SERVER_NAME, type: "http", url, headers: { Authorization: bearer } };
  const vscode = `vscode:mcp/install?${encodeURIComponent(JSON.stringify(vscodeCfg))}`;
  return { claudeCode, claudeDesktop, cursor, vscode };
}
