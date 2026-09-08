/** Customer documents/attachments (§18). Files in Vercel Blob; metadata in DB. */
import { eq, desc } from "drizzle-orm";
import { getDb } from "@/db";
import { documents, type DocumentRow } from "@/db/schema";

export function blobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export async function listDocuments(customerKey: string): Promise<DocumentRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(documents)
    .where(eq(documents.customerKey, customerKey))
    .orderBy(desc(documents.createdAt));
}
