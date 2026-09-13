import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import { getCredentials } from "@/lib/settings";
import { validateTwilioSignature } from "@/lib/messaging";
import { signedUrl } from "@/lib/twilio/webhook-auth";
import { secretsMatch } from "@/lib/auth/auth";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  queued: "queued",
  sending: "sent",
  sent: "sent",
  delivered: "delivered",
  read: "delivered",
  undelivered: "failed",
  failed: "failed",
};

export async function POST(req: Request) {
  const c = await getCredentials();
  const form = await req.formData().catch(() => null);
  if (!form) return new Response("", { status: 204 });

  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  // Auth: URL secret OR a valid Twilio signature. The signature must be computed
  // over the PUBLIC url Twilio signed (signedUrl) — behind a proxy req.url's host is
  // the internal deployment URL, which would make this factor silently never match
  // (mirrors the inbound SMS route).
  const key = new URL(req.url).searchParams.get("key");
  const sig = req.headers.get("x-twilio-signature");
  const keyOk = secretsMatch(key, c.inboundWebhookSecret);
  const sigOk = !!sig && !!c.twilioAuthToken && validateTwilioSignature(signedUrl(req), params, sig, c.twilioAuthToken);
  if (!keyOk && !sigOk) return NextResponse.json({ error: "unauthorized" }, { status: 403 });

  const sid = params.MessageSid || params.SmsSid;
  const raw = params.MessageStatus || params.SmsStatus;
  // Only act on statuses we recognise — an unmapped value must never be written
  // over a real status (rank-1 default would let it clobber "sent"/"queued").
  const mapped = raw ? STATUS[raw] : undefined;
  if (sid && mapped) {
    const db = await getDb();
    // Twilio retries and reorders callbacks — apply monotonically (queued <
    // sent < delivered; failed terminal) so a late "sent" can't regress a
    // "delivered", and never blank a recorded error unless a new code arrives.
    const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, failed: 3 };
    const newRank = RANK[mapped] ?? 1;
    const set: { status: string; error?: string } = { status: mapped };
    if (params.ErrorCode) set.error = `Twilio ${params.ErrorCode}`;
    await db
      .update(messages)
      .set(set)
      .where(
        and(
          eq(messages.externalId, sid),
          sql`(case ${messages.status} when 'queued' then 0 when 'sent' then 1 when 'delivered' then 2 when 'failed' then 3 else 0 end) <= ${newRank}`,
        ),
      );
  }
  return new Response("", { status: 204 });
}
