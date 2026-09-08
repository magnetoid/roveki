/**
 * AI segment strategy (feedback #16): the Strategy card on a segment's detail
 * page, generated from THAT segment's live data — its criteria, size and the
 * actual profile of its members — instead of a canned play matched by slug.
 * Graceful-off: with no AI configured (or a bad model response) the canned play
 * still renders, so the card never breaks.
 */
import { getClient } from "@/db";
import { cached, bustCache } from "@/lib/cache";
import { aiComplete } from "@/lib/crm/ai-summary";
import { isAiConfigured } from "@/lib/settings";
import { brandContext } from "@/lib/brand";
import { describeCriteria } from "./describe";
import { getSegment } from "./service";
import { segmentPlay } from "@/lib/playbook";
import type { Segment } from "@/db/schema";

export interface SegmentStrategy {
  name: string;
  whatItIs: string;
  whyItMatters: string;
  howToTarget: string;
  channel: string;
  timing: string;
  offer: string;
  /** 3–5 concrete next steps, only present on AI-generated strategies. */
  actions: string[];
  /** false = the canned fallback play (AI off or generation failed). */
  ai: boolean;
  model: string | null;
  generatedAt: string | null;
}

interface Mix {
  k: string;
  n: number;
}

interface SegmentFacts {
  members: number;
  avgSpent: number;
  avgOrders: number;
  avgRecency: number;
  lifecycle: Mix[];
  rfm: Mix[];
}

/** Aggregate profile of the segment's current members (snapshot table — the
 * strategy describes the audience shape, day-old membership is fine). */
async function segmentFacts(id: number): Promise<SegmentFacts> {
  const c = getClient();
  const base = `FROM segment_members sm JOIN customer_metrics m ON m.customer_key = sm.customer_key WHERE sm.segment_id = $1`;
  const [{ rows: totals }, { rows: lifecycle }, { rows: rfm }] = await Promise.all([
    c.query<{ members: number; avg_spent: number; avg_orders: number; avg_recency: number }>(
      `SELECT count(*)::int AS members,
              COALESCE(AVG(m.total_spent), 0)::float8 AS avg_spent,
              COALESCE(AVG(m.paid_orders_count), 0)::float8 AS avg_orders,
              COALESCE(AVG(m.recency_days), 0)::float8 AS avg_recency
       ${base}`,
      [id],
    ),
    c.query<Mix>(`SELECT COALESCE(m.lifecycle_stage, 'Unknown') AS k, count(*)::int AS n ${base} GROUP BY 1 ORDER BY 2 DESC LIMIT 4`, [id]),
    c.query<Mix>(`SELECT COALESCE(m.rfm_segment, 'Unscored') AS k, count(*)::int AS n ${base} GROUP BY 1 ORDER BY 2 DESC LIMIT 4`, [id]),
  ]);
  const t = totals[0];
  return {
    members: Number(t?.members ?? 0),
    avgSpent: Number(t?.avg_spent ?? 0),
    avgOrders: Number(t?.avg_orders ?? 0),
    avgRecency: Number(t?.avg_recency ?? 0),
    lifecycle: lifecycle as Mix[],
    rfm: rfm as Mix[],
  };
}

function fallbackStrategy(seg: Segment): SegmentStrategy {
  const play = segmentPlay(seg.category, seg.slug);
  return {
    name: play.name,
    whatItIs: play.whatItIs,
    whyItMatters: play.whyItMatters,
    howToTarget: play.howToTarget,
    channel: play.channel,
    timing: play.timing,
    offer: play.offer,
    actions: [],
    ai: false,
    model: null,
    generatedAt: null,
  };
}

const str = (v: unknown, max = 600): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Parse the model's JSON — returns null on any shape problem so the caller can
 * decide not to cache a bad answer. */
function parseStrategy(text: string): Omit<SegmentStrategy, "ai" | "model" | "generatedAt"> | null {
  const raw = text.replace(/```json|```/g, "").match(/\{[\s\S]*\}/)?.[0];
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const out = {
      name: str(j.name, 80),
      whatItIs: str(j.whatItIs),
      whyItMatters: str(j.whyItMatters),
      howToTarget: str(j.howToTarget),
      channel: str(j.channel, 80),
      timing: str(j.timing, 80),
      offer: str(j.offer, 120),
      actions: Array.isArray(j.actions) ? j.actions.map((a) => str(a, 220)).filter(Boolean).slice(0, 5) : [],
    };
    if (!out.name || !out.whatItIs || !out.whyItMatters || !out.howToTarget) return null;
    return out;
  } catch {
    return null;
  }
}

class StrategyGenerationError extends Error {}

/**
 * The strategy for one segment. Cached a week per (segment, criteria version) —
 * `updatedAt` is in the key, so editing the criteria regenerates naturally.
 * `refresh` busts the entry first (rate-limited at the route). A generation or
 * parse failure falls back to the canned play WITHOUT caching it, so the next
 * visit retries the model.
 */
export async function getSegmentStrategy(id: number, opts: { refresh?: boolean } = {}): Promise<SegmentStrategy | null> {
  const seg = await getSegment(id);
  if (!seg) return null;
  if (!(await isAiConfigured())) return fallbackStrategy(seg);

  const key = `segstrategy:${id}:${seg.updatedAt?.getTime() ?? 0}`;
  if (opts.refresh) await bustCache(key);

  try {
    return await cached(key, 7 * 86_400, async () => {
      const [facts, brand] = await Promise.all([segmentFacts(id), brandContext()]);
      const mix = (m: Mix[]) => m.map((x) => `${x.k} ${x.n}`).join(", ") || "n/a";
      const system = [
        "You are a CRM strategist for a UK B2B skincare/aesthetics distributor. You write ONE actionable outreach strategy for a customer segment, grounded ONLY in the data provided — never invent numbers.",
        "Respond with STRICT JSON only (no prose, no markdown fences) with keys:",
        `{"name": string (short play name), "whatItIs": string, "whyItMatters": string (reference the actual numbers), "howToTarget": string, "channel": string, "timing": string, "offer": string, "actions": string[] (3-5 concrete next steps for the sales team)}`,
        "British English. Money is GBP, ex-VAT.",
        brand,
      ].join(" ");
      const prompt = [
        `Segment: "${seg.name}"${seg.description ? ` — ${seg.description}` : ""}`,
        `Rule: ${describeCriteria(seg.criteria)}`,
        `Members right now: ${facts.members}`,
        `Average spend (ex-VAT, all time): £${facts.avgSpent.toFixed(0)} · average paid orders: ${facts.avgOrders.toFixed(1)} · average days since last order: ${facts.avgRecency.toFixed(0)}`,
        `Lifecycle mix: ${mix(facts.lifecycle)}`,
        `RFM mix: ${mix(facts.rfm)}`,
      ].join("\n");
      const { text, model } = await aiComplete(prompt, system, { maxTokens: 900 });
      const parsed = parseStrategy(text);
      // Throwing prevents cached() from storing anything — a flaky answer must
      // not become the segment's strategy for a week.
      if (!parsed) throw new StrategyGenerationError("unparseable strategy response");
      return { ...parsed, ai: true, model: model ?? null, generatedAt: new Date().toISOString() };
    });
  } catch (err) {
    console.error(`[segments] strategy generation failed for ${id}:`, err);
    return fallbackStrategy(seg);
  }
}
