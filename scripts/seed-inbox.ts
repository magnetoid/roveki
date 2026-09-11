/**
 * Seed DEMO inbox data so the unified Inbox (messaging channels + website chat)
 * can be previewed with realistic content. Additive and fully reversible — all
 * rows are marked (demo customer keys end in `@rovekidemo.test`, messages carry
 * external_id='demo-seed', chat sessions use a demo page_url) so a re-run or
 * `--clean` removes exactly this demo data and nothing else.
 *
 *   pnpm seed:inbox           # (re)insert the demo conversations
 *   pnpm seed:inbox --clean   # remove the demo conversations only
 *
 * Targets Neon when DATABASE_URL is set, else local PGlite (prints which).
 */
import { getDb, getClient, closeDb, isHostedDb, type DB } from "@/db";
import { customerMetrics, customerContact, customerProfile, messages, chatSessions } from "@/db/schema";
import { randomUUID } from "node:crypto";

const DEMO_EMAIL = "@rovekidemo.test";
const DEMO_EXTID = "demo-seed";
const DEMO_PAGE = "https://rovekidemo.test/chat";
const H = 3_600_000;
const now = Date.now();
const ago = (hours: number) => new Date(now - hours * H);

async function clean() {
  const c = getClient();
  // Order: messages first (they reference sessions/customers by value, no FK).
  await c.query(
    `DELETE FROM messages WHERE external_id = $1 OR session_id IN (SELECT id FROM chat_sessions WHERE page_url = $2)`,
    [DEMO_EXTID, DEMO_PAGE],
  );
  await c.query(`DELETE FROM chat_sessions WHERE page_url = $1`, [DEMO_PAGE]);
  await c.query(`DELETE FROM customer_contact WHERE customer_key LIKE $1`, [`%${DEMO_EMAIL}`]);
  await c.query(`DELETE FROM customer_profile WHERE customer_key LIKE $1`, [`%${DEMO_EMAIL}`]);
  await c.query(`DELETE FROM customer_metrics WHERE customer_key LIKE $1`, [`%${DEMO_EMAIL}`]);
}

async function main() {
  const doClean = process.argv.includes("--clean");
  const db: DB = await getDb();
  console.log(`target DB: ${isHostedDb ? "Neon (hosted)" : "local PGlite"}`);

  console.log("removing any existing demo inbox data…");
  await clean();
  if (doClean) {
    console.log("✓ demo inbox data removed");
    await closeDb();
    return;
  }

  /* Demo customers (so messaging-channel rows resolve a name + link). company
   * powers the Companies page — Glow Aesthetics has two contacts on purpose. */
  const customers = [
    { key: `jane.okafor${DEMO_EMAIL}`, first: "Jane", last: "Okafor", type: "clinic", stage: "Active", company: "Glow Aesthetics Clinic", city: "London", country: "GB", phone: "+44 20 7946 1001" },
    { key: `dr.patel${DEMO_EMAIL}`, first: "Anil", last: "Patel", type: "prescriber", stage: "At-Risk", company: "Patel Skin & Laser", city: "Manchester", country: "GB", phone: "+44 161 496 0192" },
    { key: `amy.nurse${DEMO_EMAIL}`, first: "Amy", last: "Whitfield", type: "nurse", stage: "Active", company: "Riverside Medispa", city: "Leeds", country: "GB", phone: "+44 113 496 0233" },
    { key: `marco.rossi${DEMO_EMAIL}`, first: "Marco", last: "Rossi", type: "wholesale", stage: "New", company: "Rossi Wholesale Ltd", city: "Milan", country: "IT", phone: "+39 02 1234 5678" },
    { key: `sofia.varga${DEMO_EMAIL}`, first: "Sofia", last: "Varga", type: "clinic", stage: "Active", company: "Glow Aesthetics Clinic", city: "London", country: "GB", phone: "+44 20 7946 1002" },
  ];
  await db.insert(customerMetrics).values(
    customers.map((c, i) => ({
      customerKey: c.key,
      email: c.key,
      firstName: c.first,
      lastName: c.last,
      ordersCount: 3 + i,
      paidOrdersCount: 3 + i,
      totalSpent: String(420 + i * 137),
      lastOrderAt: ago(24 * (i + 3)),
      lifecycleStage: c.stage,
      healthStatus: i === 1 ? "At risk" : "Healthy",
    })),
  );
  await db.insert(customerContact).values(
    customers.map((c) => ({
      customerKey: c.key,
      name: `${c.first} ${c.last}`,
      phone: c.phone,
      company: c.company,
      city: c.city,
      country: c.country,
      sourceDate: ago(48),
    })),
  );
  await db.insert(customerProfile).values(
    customers.map((c) => ({ customerKey: c.key, customerType: c.type })),
  );

  /* Messaging-channel conversations (sms / whatsapp / email / telegram). */
  const msgs: (typeof messages.$inferInsert)[] = [
    { customerKey: customers[0].key, channel: "whatsapp", direction: "in", body: "Hi! When can I reorder the Vitamin C serum? Almost out 🙏", status: "received", createdAt: ago(2) },
    { customerKey: customers[0].key, channel: "whatsapp", direction: "out", body: "Hi Jane — I can get that out today. Same 30ml as last time?", status: "sent", createdAt: ago(1.6) },
    { customerKey: customers[1].key, channel: "email", direction: "in", subject: "Invoice query — order #10482", body: "Could you resend the VAT invoice for last month's order? Thanks, Dr Patel", status: "received", createdAt: ago(5) },
    { customerKey: customers[1].key, channel: "email", direction: "out", subject: "Re: Invoice query — order #10482", body: "Of course — attached. Let me know if you need it addressed to the clinic.", status: "sent", createdAt: ago(4.4) },
    { customerKey: customers[2].key, channel: "sms", direction: "in", body: "Do you have the new enzyme peel back in stock yet?", status: "received", createdAt: ago(7) },
    { customerKey: customers[3].key, channel: "telegram", direction: "in", body: "Ciao! Interested in wholesale pricing for the sunscreen range.", status: "received", createdAt: ago(26) },
    { customerKey: customers[3].key, channel: "telegram", direction: "out", body: "Hi Marco — sending our wholesale sheet now. Minimum order is 12 units.", status: "sent", createdAt: ago(25) },
    { customerKey: customers[4].key, channel: "sms", direction: "in", body: "Got the samples, thank you! The retinol is lovely.", status: "received", createdAt: ago(30) },
  ].map((m) => ({ ...m, externalId: DEMO_EXTID }));
  await db.insert(messages).values(msgs);

  /* Website live-chat sessions (one anonymous, one linked, one closed). */
  const sessions = [
    { name: null as string | null, email: null as string | null, key: null as string | null, status: "open", last: ago(0.5),
      turns: [
        { dir: "in", body: "Is the mineral sunscreen ok for very sensitive skin?", at: ago(0.6) },
        { dir: "out", body: "Yes — it's fragrance-free and dermatologist-tested. Want the ingredient list?", at: ago(0.5) },
        { dir: "in", body: "Please!", at: ago(0.48) },
      ] },
    { name: "Sofia Varga", email: customers[4].key, key: customers[4].key, status: "open", last: ago(3),
      turns: [
        { dir: "in", body: "Hi, do I need training before ordering the professional peel?", at: ago(3.2) },
        { dir: "out", body: "Hi Sofia — yes, the Level 2 course. I can enrol you this week.", at: ago(3) },
      ] },
    { name: "Liam Chen", email: null, key: null, status: "closed", last: ago(48),
      turns: [
        { dir: "in", body: "What are your delivery times to Manchester?", at: ago(49) },
        { dir: "out", body: "Next-day if ordered before 2pm. Thanks for chatting!", at: ago(48) },
      ] },
  ];
  for (const s of sessions) {
    const [row] = await db
      .insert(chatSessions)
      .values({
        token: randomUUID(),
        customerKey: s.key,
        visitorName: s.name,
        visitorEmail: s.email,
        pageUrl: DEMO_PAGE,
        status: s.status,
        lastMessageAt: s.last,
      })
      .returning({ id: chatSessions.id });
    await db.insert(messages).values(
      s.turns.map((t) => ({
        customerKey: s.key,
        channel: "chat",
        direction: t.dir,
        sessionId: row.id,
        body: t.body,
        status: t.dir === "in" ? "received" : "sent",
        externalId: DEMO_EXTID,
        createdAt: t.at,
      })),
    );
  }

  console.log(
    `✓ seeded demo inbox: ${customers.length} customers, ${msgs.length} messages, ${sessions.length} chat sessions`,
  );
  console.log("  view at /inbox — remove later with: pnpm seed:inbox --clean");
  await closeDb();
}

main().catch((err) => {
  console.error("✗ seed-inbox failed:", err);
  process.exit(1);
});
