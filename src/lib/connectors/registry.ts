/**
 * Connector registry runtime — resolve a connector, run its live test, persist
 * the result to connection_status, and build the serializable views for the
 * Settings → Connectors page. Definitions live in ./connector-defs, validators
 * in ./connector-validators, types in ./registry-types.
 */
import { getDb } from "@/db";
import { isStoreOn } from "@/lib/plugins";
import { connectionStatus } from "@/db/schema";
import {
  getCredentials,
  isOmnisendWriteEnabled,
  isWpWriteEnabled,
  publicAppUrl,
  getWordpressPairingState,
} from "@/lib/settings";
import { collectConnectorStats } from "./stats";
import type { ValidationResult } from "@/lib/connections/types";
import { ok, fail } from "./connector-validators";
import { CONNECTORS } from "./connector-defs";
import type { ConnectorId, ConnectorDef, ConnectorField, ConnectorGuide, ConnectorResource, ConnectorView } from "./registry-types";

// Re-export the public type API so existing "@/lib/connectors/registry" imports keep working.
export type { ConnectorId, ConnectorField, ConnectorGuide, ConnectorResource, ConnectorView };

export function getConnector(id: string): ConnectorDef | undefined {
  return CONNECTORS.find((c) => c.id === id);
}

async function persist(id: ConnectorId, r: ValidationResult): Promise<void> {
  const db = await getDb();
  const row = {
    connection: id,
    ok: r.ok,
    latencyMs: r.latencyMs,
    message: r.message,
    detail: r.detail ?? null,
    checkedAt: new Date(),
  };
  await db
    .insert(connectionStatus)
    .values(row)
    .onConflictDoUpdate({ target: connectionStatus.connection, set: row });
}

/** Run a connector's live test and persist the result for the widget light.
 * Presence-only connectors (no API to call) record configured-as-ok. */
export async function testConnector(id: ConnectorId): Promise<ValidationResult> {
  const def = getConnector(id);
  if (!def) throw new Error(`Unknown connector: ${id}`);
  let result: ValidationResult;
  if (def.test) {
    result = (await def.configured())
      ? await def.test()
      : fail(`${def.name} is not configured yet — fill in the fields and Connect first.`);
  } else {
    result = (await def.configured())
      ? ok("Configured (this connector has no live check).")
      : fail(`${def.name} is not configured yet.`);
  }
  await persist(id, result);
  return result;
}

/** Ready-to-paste values per connector — webhook URLs, the chat embed snippet.
 * Only produced once their prerequisites (secret / key) are saved. */
function resourcesFor(
  id: ConnectorId,
  creds: Awaited<ReturnType<typeof getCredentials>>,
  appUrl: string,
): ConnectorResource[] {
  const app = appUrl || "https://your-crm.example.com";
  const secret = creds.inboundWebhookSecret;
  switch (id) {
    case "twilio":
      return secret
        ? [{ label: "Inbound SMS/WhatsApp webhook URL", value: `${app}/api/webhooks/twilio?key=${encodeURIComponent(secret)}` }]
        : [];
    case "telegram":
      return secret
        ? [{ label: "Inbound webhook URL (register via Telegram setWebhook)", value: `${app}/api/webhooks/telegram?key=${encodeURIComponent(secret)}` }]
        : [];
    case "livechat":
      return creds.chatWidgetKey
        ? [
            {
              label: "Embed snippet (paste before </body>)",
              value: `<script src="${app}/api/widget/embed" data-key="${creds.chatWidgetKey}" async></script>`,
              multiline: true,
            },
          ]
        : [];
    case "stripe":
      return [{ label: "Webhook endpoint URL (events: invoice.*)", value: `${app}/api/stripe/webhook` }];
    case "superpayments":
      return [{ label: "Webhook endpoint URL", value: `${app}/api/superpayments/webhook` }];
    default:
      return [];
  }
}

/** Full widget list: registry + configured + last test light + usage stats. */
export async function listConnectorViews(): Promise<ConnectorView[]> {
  const db = await getDb();
  const [rows, stats, creds, omniWrite, wpWrite, storeOn] = await Promise.all([
    db.select().from(connectionStatus),
    collectConnectorStats(),
    getCredentials(),
    isOmnisendWriteEnabled(),
    isWpWriteEnabled(),
    isStoreOn(),
  ]);
  const appUrl = publicAppUrl();
  const credsByKey = creds as unknown as Record<string, unknown>;
  // Secrets never reach the client: password fields are masked to ••••last4.
  const maskValue = (v: unknown, type: "text" | "password"): string | null => {
    if (typeof v !== "string" || !v) return null;
    return type === "password" ? `••••${v.slice(-4)}` : v;
  };
  const lastById = new Map(rows.map((r) => [r.connection, r]));

  return Promise.all(
    // Store connectors are hidden, not disconnected: saved credentials stay put
    // and sync keeps running (getConnector/testConnector still resolve them).
    CONNECTORS.filter((def) => storeOn || !def.store).map(async (def) => {
      const configured = await def.configured();
      const last = lastById.get(def.id);
      const lastTest = last
        ? { ok: last.ok === true, message: last.message, checkedAt: last.checkedAt?.toISOString() ?? null }
        : null;
      const light: ConnectorView["light"] = !configured
        ? "gray"
        : lastTest === null || lastTest.ok
          ? "green"
          : "red";
      const masked: Record<string, string | null> = {};
      for (const f of def.fields) {
        masked[f.key] = maskValue(credsByKey[f.key], f.type);
      }
      const guide: ConnectorGuide = {
        ...def.guide,
        // Substitute the deployment URL into guide steps ({app} placeholder).
        steps: def.guide.steps.map((s) => s.replace(/\{app\}/g, appUrl || "https://your-crm.example.com")),
      };
      return {
        id: def.id,
        name: def.name,
        category: def.category,
        description: def.description,
        fields: def.fields,
        guide,
        configured,
        light,
        lastTest,
        stats: stats[def.id] ?? [],
        masked,
        resources: resourcesFor(def.id, creds, appUrl),
        writeEnabled: def.id === "omnisend" ? omniWrite : def.id === "wordpress" ? wpWrite : null,
        writeEndpoint:
          def.id === "omnisend"
            ? "/api/connections/omnisend/write"
            : def.id === "wordpress"
              ? "/api/connections/wp/write"
              : null,
        pairing: def.id === "wordpress" ? await getWordpressPairingState() : null,
      };
    }),
  );
}
