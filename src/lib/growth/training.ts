/** Training tracking (§23) — completed product training and which restricted
 * products the contact is therefore cleared to buy. */
import { eq, desc } from "drizzle-orm";
import { getDb } from "@/db";
import { customerTraining, type CustomerTrainingRow } from "@/db/schema";

export async function listTraining(customerKey: string): Promise<CustomerTrainingRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(customerTraining)
    .where(eq(customerTraining.customerKey, customerKey))
    .orderBy(desc(customerTraining.completedAt), desc(customerTraining.createdAt));
}
