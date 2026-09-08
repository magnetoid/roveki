/** DB-backed message-template store (server-only). The client-safe types and
 * built-in defaults live in `templates.ts`. */
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { messageTemplates, type MessageTemplateRow } from "@/db/schema";
import { DEFAULT_TEMPLATES, type TemplateChannel } from "@/lib/messaging/templates";
import { clean } from "@/lib/normalize";

export type { MessageTemplateRow };

export interface TemplateInput {
  name: string;
  channel: string;
  category?: string | null;
  subject?: string | null;
  body: string;
  /** "plain" (default) or "html" (designed emails/newsletters). */
  format?: string;
  /** GrapesJS project JSON for html templates — re-opens the drag-drop designer. */
  designDoc?: unknown | null;
  enabled?: boolean;
}

function normFormat(f?: string): "plain" | "html" {
  return f === "html" ? "html" : "plain";
}

const CHANNELS = new Set<TemplateChannel>(["any", "email", "sms", "whatsapp", "telegram"]);
function normChannel(c?: string): string {
  return c && CHANNELS.has(c as TemplateChannel) ? c : "any";
}
/** All templates, or those usable on a given channel (the channel + "any"). */
export async function listTemplates(channel?: string): Promise<MessageTemplateRow[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(messageTemplates)
    .orderBy(asc(messageTemplates.channel), asc(messageTemplates.name));
  if (!channel || channel === "all") return rows;
  return rows.filter((r) => r.channel === channel || r.channel === "any");
}

export async function getTemplate(id: number): Promise<MessageTemplateRow | null> {
  const db = await getDb();
  const [row] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, id)).limit(1);
  return row ?? null;
}

export async function createTemplate(input: TemplateInput, userId: number): Promise<MessageTemplateRow> {
  const db = await getDb();
  const [row] = await db
    .insert(messageTemplates)
    .values({
      name: clean(input.name, 120) ?? "Untitled",
      channel: normChannel(input.channel),
      category: clean(input.category, 60),
      subject: clean(input.subject, 200),
      body: input.body ?? "",
      format: normFormat(input.format),
      designDoc: input.designDoc ?? null,
      enabled: input.enabled ?? true,
      createdBy: userId,
    })
    .returning();
  return row;
}

export async function updateTemplate(
  id: number,
  input: Partial<TemplateInput>,
): Promise<MessageTemplateRow | null> {
  const db = await getDb();
  const set: Partial<typeof messageTemplates.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) set.name = clean(input.name, 120) ?? "Untitled";
  if (input.channel !== undefined) set.channel = normChannel(input.channel);
  if (input.category !== undefined) set.category = clean(input.category, 60);
  if (input.subject !== undefined) set.subject = clean(input.subject, 200);
  if (input.body !== undefined) set.body = input.body;
  if (input.format !== undefined) set.format = normFormat(input.format);
  if (input.designDoc !== undefined) set.designDoc = input.designDoc;
  if (input.enabled !== undefined) set.enabled = input.enabled;
  const [row] = await db.update(messageTemplates).set(set).where(eq(messageTemplates.id, id)).returning();
  return row ?? null;
}

export async function deleteTemplate(id: number): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .delete(messageTemplates)
    .where(eq(messageTemplates.id, id))
    .returning({ id: messageTemplates.id });
  return rows.length > 0;
}

/** Insert any built-in default whose name isn't already present. Idempotent —
 * safe to call repeatedly (used on first run and the "Restore defaults" action). */
export async function seedDefaultTemplates(userId?: number): Promise<{ inserted: number }> {
  const db = await getDb();
  const existing = await db.select({ name: messageTemplates.name }).from(messageTemplates);
  const have = new Set(existing.map((r) => r.name.toLowerCase()));
  const toAdd = DEFAULT_TEMPLATES.filter((t) => !have.has(t.label.toLowerCase()));
  if (toAdd.length === 0) return { inserted: 0 };
  await db.insert(messageTemplates).values(
    toAdd.map((t) => ({
      name: t.label,
      channel: t.channel,
      category: t.category ?? null,
      subject: t.subject ?? null,
      body: t.body,
      enabled: true,
      createdBy: userId ?? null,
    })),
  );
  return { inserted: toAdd.length };
}
