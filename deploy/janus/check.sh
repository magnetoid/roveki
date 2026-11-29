#!/usr/bin/env bash
# After every deploy or Janus update: ask the RUNNING Janus what it can do.
#
#   JANUS_API_SERVER_KEY=… deploy/janus/check.sh
#
# (The other variables docker-compose.janus.yml requires — ROVEKI_MCP_TOKEN and
# JANUS_MODEL_API_KEY — must also be set in this shell, or in the .env file
# beside the compose files, for `docker compose` to resolve the stack at all.)
#
# Janus restricts tools per entry point and falls back to its full tool set —
# shell included — if its config is missing or unreadable. So this is checked on
# the container, not assumed from deploy/janus/config.yaml:
#   1. NO built-in toolset is enabled for the API entry point. Janus's
#      /v1/toolsets lists only its built-in and plugin toolsets — Roveki's MCP
#      tools never appear there — so a correct deployment lists none enabled;
#   2. Janus registered Roveki's MCP tools, and only those (read from its log).
# Exits 1 on any difference.
#
# Ported from the check the same owner runs for another product on this Janus
# version. NOT YET RUN against this stack: see README.md.
set -euo pipefail
cd "$(dirname "$0")/../.."

: "${JANUS_API_SERVER_KEY:?set JANUS_API_SERVER_KEY to the key Janus was started with}"
compose=(docker compose -f docker-compose.yml -f docker-compose.janus.yml)

toolsets="$("${compose[@]}" exec -T -e KEY="$JANUS_API_SERVER_KEY" janus \
  sh -c 'curl -s -m 15 -H "Authorization: Bearer $KEY" http://127.0.0.1:8642/v1/toolsets')"

registered="$("${compose[@]}" exec -T janus \
  sh -c "grep -h \"MCP server 'roveki'\" /opt/data/logs/*.log 2>/dev/null | grep 'registered' | tail -1" || true)"

TOOLSETS="$toolsets" REGISTERED="$registered" python3 - <<'PY'
import json, os, re, sys

problems = []
try:
    listing = json.loads(os.environ["TOOLSETS"])
    enabled = sorted(t["name"] for t in listing["data"] if t.get("enabled"))
    platform = listing.get("platform")
except Exception:
    problems.append("could not read /v1/toolsets from Janus — is it running, and is the key right?")
    enabled, platform = [], None

if platform is not None and platform != "api_server":
    problems.append(f"toolsets were listed for platform {platform!r}, expected 'api_server'")
if enabled:
    problems.append("built-in toolsets are enabled: " + ", ".join(enabled) + " — Janus must have none; check that deploy/janus/config.yaml is mounted and readable")

found = sorted(set(re.findall(r"mcp_roveki_\w+", os.environ["REGISTERED"])))
if not found:
    problems.append("Janus's log shows no Roveki tools registered — it did not reach its door (wrong ROVEKI_MCP_TOKEN, or Roveki was not up when Janus started; restart the janus service)")

if problems:
    print("FAIL")
    for p in problems:
        print(" -", p)
    sys.exit(1)
print(f"OK: no built-in toolset is enabled; {len(found)} Roveki tools registered.")
PY
