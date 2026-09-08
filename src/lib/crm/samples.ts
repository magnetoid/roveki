/** Sample tracking (§23) — which products were sent as samples, when, and
 * whether they converted to a later order. */
import { eq, desc } from "drizzle-orm";
import { getDb } from "@/db";
import { customerSamples, type CustomerSampleRow } from "@/db/schema";

export async function listSamples(customerKey: string): Promise<CustomerSampleRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(customerSamples)
    .where(eq(customerSamples.customerKey, customerKey))
    .orderBy(desc(customerSamples.sentAt), desc(customerSamples.createdAt));
}
