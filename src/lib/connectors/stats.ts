/**
 * Usage counters for the Connectors page widgets — how much each connector
 * has read/written, from the tables that already record the work (messages,
 * sync runs, invoices, payment links, push log, prospects…). All-time counts;
 * cheap indexed aggregates, admin-page only.
 */
import { and, count, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  backupRuns,
  calls,
  chatSessions,
  customerAiSummary,
  invoices,
  leadProspects,
  messages,
  omnisendCampaigns,
  omnisendContacts,
  omnisendPushLog,
  paymentLinks,
  pushLog,
  pushSubscriptions,
  syncRuns,
  wooOrders,
  wooProducts,
} from "@/db/schema";
import { appLocale } from "@/lib/format";

export interface ConnectorStat {
  label: string;
  value: string;
}

const n = (v: number) => v.toLocaleString(appLocale());

export async function collectConnectorStats(): Promise<Record<string, ConnectorStat[]>> {
  const db = await getDb();

  const [
    msgRows,
    [woo],
    [wooProd],
    [lastSync],
    [omniContacts],
    [omniCampaigns],
    [omniPushes],
    [chats],
    [pushSubs],
    [pushesSent],
    [invAll],
    [invPaid],
    [linksAll],
    [linksPaid],
    [prospectsAll],
    [prospectsImported],
    [aiSummaries],
    [callsMade],
  ] = await Promise.all([
    // One grouped query covers every messaging channel in both directions.
    db
      .select({ channel: messages.channel, direction: messages.direction, c: count() })
      .from(messages)
      .where(ne(messages.status, "failed"))
      .groupBy(messages.channel, messages.direction),
    db.select({ c: count() }).from(wooOrders),
    db.select({ c: count() }).from(wooProducts),
    db
      .select({ finishedAt: syncRuns.finishedAt })
      .from(syncRuns)
      .where(and(eq(syncRuns.status, "success"), sql`${syncRuns.type} in ('full','incremental','pipeline')`))
      .orderBy(desc(syncRuns.finishedAt))
      .limit(1),
    db.select({ c: count() }).from(omnisendContacts),
    db.select({ c: count() }).from(omnisendCampaigns),
    db.select({ c: count() }).from(omnisendPushLog),
    db.select({ c: count() }).from(chatSessions),
    db.select({ c: count() }).from(pushSubscriptions),
    db.select({ c: count() }).from(pushLog),
    db.select({ c: count() }).from(invoices),
    db.select({ c: count() }).from(invoices).where(eq(invoices.status, "paid")),
    db.select({ c: count() }).from(paymentLinks),
    db.select({ c: count() }).from(paymentLinks).where(eq(paymentLinks.status, "paid")),
    db.select({ c: count() }).from(leadProspects),
    db.select({ c: count() }).from(leadProspects).where(eq(leadProspects.status, "imported")),
    db.select({ c: count() }).from(customerAiSummary).where(isNotNull(customerAiSummary.summary)),
    db.select({ c: count() }).from(calls),
  ]);

  const [[backupsDone], [lastBackup]] = await Promise.all([
    db.select({ c: count() }).from(backupRuns).where(eq(backupRuns.status, "done")),
    db
      .select({ finishedAt: backupRuns.finishedAt })
      .from(backupRuns)
      .where(eq(backupRuns.status, "done"))
      .orderBy(desc(backupRuns.finishedAt))
      .limit(1),
  ]);

  const msg = (channel: string, direction: "out" | "in"): number =>
    msgRows.find((r) => r.channel === channel && r.direction === direction)?.c ?? 0;

  return {
    woocommerce: [
      { label: "Orders imported", value: n(woo.c) },
      { label: "Products", value: n(wooProd.c) },
      ...(lastSync?.finishedAt
        ? [{ label: "Last sync", value: lastSync.finishedAt.toLocaleDateString(appLocale()) }]
        : []),
    ],
    omnisend: [
      { label: "Contacts read", value: n(omniContacts.c) },
      { label: "Campaigns read", value: n(omniCampaigns.c) },
      { label: "Pushes written", value: n(omniPushes.c) },
    ],
    twilio: [
      { label: "SMS sent", value: n(msg("sms", "out")) },
      { label: "WhatsApp sent", value: n(msg("whatsapp", "out")) },
      { label: "Received", value: n(msg("sms", "in") + msg("whatsapp", "in")) },
      { label: "Calls made", value: n(callsMade.c) },
    ],
    telegram: [
      { label: "Sent", value: n(msg("telegram", "out")) },
      { label: "Received", value: n(msg("telegram", "in")) },
    ],
    smtp: [{ label: "Emails sent", value: n(msg("email", "out")) }],
    imap: [{ label: "Emails received", value: n(msg("email", "in")) }],
    livechat: [
      { label: "Chat sessions", value: n(chats.c) },
      { label: "Chat messages", value: n(msg("chat", "out") + msg("chat", "in")) },
    ],
    webpush: [
      { label: "Subscribers", value: n(pushSubs.c) },
      { label: "Pushes sent", value: n(pushesSent.c) },
    ],
    stripe: [
      { label: "Invoices created", value: n(invAll.c) },
      { label: "Paid", value: n(invPaid.c) },
    ],
    superpayments: [
      { label: "Payment links", value: n(linksAll.c) },
      { label: "Paid", value: n(linksPaid.c) },
    ],
    leadfinder: [
      { label: "Prospects saved", value: n(prospectsAll.c) },
      { label: "Imported as contacts", value: n(prospectsImported.c) },
    ],
    ai: [{ label: "AI summaries generated", value: n(aiSummaries.c) }],
    gdrive: [
      { label: "Backups stored", value: n(backupsDone.c) },
      ...(lastBackup?.finishedAt
        ? [{ label: "Last backup", value: lastBackup.finishedAt.toLocaleDateString(appLocale()) }]
        : []),
    ],
  };
}
