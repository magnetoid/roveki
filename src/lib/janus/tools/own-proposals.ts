/** Janus looking at what it asked for and what people decided. Without this it
 * cannot learn that a message was declined, and would ask again. */
import { z } from "zod";
import { listProposals } from "../proposals";
import { defineTool } from "./types";

export const listMyProposals = defineTool({
  name: "list_my_proposals",
  title: "What I asked for",
  description: "The actions you proposed and what a person decided: pending, executed, rejected (with their note), failed or expired. Check this before proposing something again — a rejected proposal is an answer, not something to retry.",
  risk: "read",
  input: { status: z.enum(["pending", "executed", "rejected", "failed", "expired"]).optional(), limit: z.number().int().min(1).max(50).optional() },
  example: { status: "rejected" },
  summarize: (a) => (a.status ? `Checked my ${a.status} proposals` : "Checked my proposals"),
  run: async (a) => {
    const rows = await listProposals({ status: a.status ? [a.status] : undefined, limit: a.limit ?? 20 });
    return {
      count: rows.length,
      proposals: rows.map((p) => ({
        id: p.id,
        tool: p.tool,
        title: p.title,
        status: p.status,
        askedAt: p.createdAt,
        decidedAt: p.decidedAt,
        // A person's note back to Janus. Staff text, so it may guide what Janus does next.
        decisionNote: p.decisionNote,
        error: p.error,
        customerKey: p.customerKey,
      })),
    };
  },
});
