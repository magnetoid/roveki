/** Customer documents/attachments (§18). Bytes on disk; metadata in the DB. */
import { eq, desc } from "drizzle-orm";
import { getDb } from "@/db";
import { documents, type DocumentRow } from "@/db/schema";

export { fileStorageConfigured } from "@/lib/storage/files";

export async function listDocuments(customerKey: string): Promise<DocumentRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(documents)
    .where(eq(documents.customerKey, customerKey))
    .orderBy(desc(documents.createdAt));
}
