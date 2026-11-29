#!/usr/bin/env bash
# After every deploy or Janus update: ask the RUNNING Janus what it can do.
#
#   JANUS_API_SERVER_KEY=… deploy/janus/check.sh
#
# Janus restricts tools per entry point and falls back to its full tool set —
# shell included — if its config is missing or unreadable. So this is checked on
# the container, not assumed from deploy/janus/config.yaml:
#   1. Janus answers on its API;
#   2. the only toolset enabled for the API entry point is `roveki`.
# Exits 1 on any difference.
set -euo pipefail
cd "$(dirname "$0")/../.."

: "${JANUS_API_SERVER_KEY:?set JANUS_API_SERVER_KEY to the key Janus was started with}"
compose=(docker compose -f docker-compose.yml -f docker-compose.janus.yml)

listing="$("${compose[@]}" exec -T -e KEY="$JANUS_API_SERVER_KEY" janus \
  sh -c 'curl -s -m 15 -H "Authorization: Bearer $KEY" http://127.0.0.1:8642/v1/toolsets')"

LISTING="$listing" python3 - <<'PY'
import json, os, sys

try:
    data = json.loads(os.environ["LISTING"])
    enabled = sorted(t["name"] for t in data["data"] if t.get("enabled"))
except Exception:
    print("Could not read /v1/toolsets from Janus. Is it running, and is the key right?")
    sys.exit(1)

if enabled != ["roveki"]:
    print("Janus has more than Roveki's tools enabled:", ", ".join(enabled) or "(none)")
    print("Expected exactly: roveki. Check deploy/janus/config.yaml is mounted and readable.")
    sys.exit(1)
print("OK: Janus's only tools are Roveki's.")
PY
