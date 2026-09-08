import { aiComplete, extractJson } from "@/lib/crm/ai-summary";
import { describeAiError } from "@/lib/crm/ai-errors";
import { getShippingPolicy } from "@/lib/settings";

/**
 * Suggest a delivery charge for a draft order from the shop's own written
 * shipping policy.
 *
 * WHY THIS IS ONLY EVER A SUGGESTION. A wrong delivery price becomes a wrong
 * customer charge — the draft's shipping amount is relayed verbatim as
 * `shipping_line.cost` when the order is created. So nothing here is applied
 * automatically: it produces a number, the reasoning behind it, and a person
 * decides. WooCommerce stays the authority; the editor's "Get delivery options
 * for this address" asks the store itself and is the figure to trust whenever
 * the store can produce one. This exists for the gap that leaves — rate cards
 * with thresholds and exceptions the store's zones don't encode, and orders
 * being built before an address is known.
 *
 * Everything here is validated as if the model were hostile, because for money
 * that is the right posture: a number is only accepted if it is finite,
 * non-negative and inside a sane bound, and anything else degrades to "I can't
 * tell you" rather than to a plausible-looking figure.
 */

export interface AdviceLine {
  name: string;
  quantity: number;
  /** Per-unit amount as the draft holds it (ex-VAT on a tax-exclusive store). */
  unitAmount: number;
}

export interface ShippingAdvice {
  /** The suggested charge, or null when the policy doesn't determine one. */
  amount: number | null;
  /** What to call it on the order ("Standard delivery"). */
  label: string;
  /** Which rule in the policy produced this — shown to the person deciding. */
  reasoning: string;
  /** True when the policy doesn't cover this order and a human must decide. */
  uncertain: boolean;
}

/** Nothing legitimate charges more delivery than this; a bigger number is a
 * model mistake (a decimal slip, or the order total echoed back as postage). */
const MAX_SENSIBLE_SHIPPING = 10_000;

/**
 * How much room the reply gets.
 *
 * This was 400, and 400 was not enough — which did not look like a bug, it
 * looked like the feature being unreliable. Models write their working out
 * before the JSON, so on any order the policy does NOT settle cleanly the
 * budget ran out mid-object and the reply ended `"reasoning": "The policy` with
 * no closing brace. Nothing could be parsed, and the operator was told
 * "Couldn't read the suggestion back — try again" — advice that could not help,
 * because the next press produces the same long deliberation.
 *
 * Measured against the real policy, on a Scottish Highlands order (whose two
 * overlapping Scotland rules are exactly the sort of thing worth asking about):
 * **5 of 6 presses returned nothing at all.** The failure was therefore
 * concentrated on precisely the orders a person needs help with — easy ones
 * always answered, hard ones never did.
 */
export const REPLY_TOKENS = 1_100;

/**
 * The VAT rate assumed ONLY to decide whether a threshold is settled either
 * way. It never computes a charge, and the prompt states the assumption out
 * loud so the figure can be sanity-checked by whoever reads the reasoning.
 * 20% is the UK standard rate; this is a single-tenant UK store (AGENTS.md).
 */
export const ASSUMED_VAT_RATE = 0.2;

export interface GoodsBand {
  /** Lowest value any threshold could be compared against. */
  low: number;
  /** Highest value any threshold could be compared against. */
  high: number;
}

/**
 * The range a policy threshold could be compared against, given what we know
 * about VAT.
 *
 * A threshold in the policy ("free over £200") never says whether it means the
 * inc-VAT or the ex-VAT figure, and the order's own basis may also be unknown.
 * Rather than ask the model to reason about that — which it did, at length,
 * getting muddled and burning the whole token budget on arithmetic — the band
 * is computed here and the conclusion handed over as a fact.
 *
 *   basis inc-VAT   the two candidate figures are S/(1+r) and S
 *   basis ex-VAT    they are S and S*(1+r)
 *   basis unknown   it is one of those two cases, so the union of both
 *
 * A threshold outside the band is decided on every basis and must not be
 * hedged. Only one inside it is genuinely undecided.
 */
export function goodsBand(subtotal: number, pricesIncludeTax: boolean | null | undefined): GoodsBand {
  const r = 1 + ASSUMED_VAT_RATE;
  const round = (n: number) => Math.round(n * 100) / 100;
  if (pricesIncludeTax === true) return { low: round(subtotal / r), high: round(subtotal) };
  if (pricesIncludeTax === false) return { low: round(subtotal), high: round(subtotal * r) };
  return { low: round(subtotal / r), high: round(subtotal * r) };
}

/**
 * Every money amount the policy mentions, smallest first.
 *
 * Handing the model a RANGE and asking it to place a threshold inside or
 * outside it was still arithmetic, and it still got it wrong: on a £250 order
 * it wrote "the £200 threshold is in the undecided range (208.33–300.00)",
 * which is simply false — and turned a correct £13.90 Cornwall answer into a
 * shrug. So the comparison is done here too, for each amount that actually
 * appears in the policy, and only the verdicts are handed over.
 *
 * Requiring a currency symbol is what keeps "3pm" and "10.30am" out of a list
 * of prices — this policy contains both.
 */
export function policyAmounts(policy: string, limit = 15): number[] {
  const seen: number[] = [];
  for (const m of policy.matchAll(/[£$€]\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n) && n > 0 && !seen.includes(n)) seen.push(n);
    if (seen.length >= limit) break;
  }
  return seen.sort((a, b) => a - b);
}

/**
 * Is this order over `amount`, whatever the VAT basis turns out to be?
 *
 * "over" is the comparison delivery thresholds are actually written with
 * ("free shipping on all orders over £200"), so the boundary is handled the way
 * the policy means it: a value exactly equal to the threshold is NOT over it.
 */
export function isOver(band: GoodsBand, amount: number): "yes" | "no" | "depends" {
  if (band.low > amount) return "yes";
  if (band.high <= amount) return "no";
  return "depends";
}

/** The verdicts, grouped into the fewest lines that say everything. */
export function describeThresholds(band: GoodsBand, amounts: number[]): string[] {
  const money = (n: number) => n.toFixed(2);
  const by = { yes: [] as number[], no: [] as number[], depends: [] as number[] };
  for (const a of amounts) by[isOver(band, a)].push(a);
  const lines: string[] = [];
  if (by.yes.length) lines.push(`This order IS over ${by.yes.map(money).join(", ")} — on every VAT basis.`);
  if (by.no.length) lines.push(`This order is NOT over ${by.no.map(money).join(", ")} — on any VAT basis.`);
  if (by.depends.length) {
    lines.push(
      `Whether it is over ${by.depends.map(money).join(", ")} DEPENDS on the VAT basis, which nobody has ` +
        "established — for a threshold in that list, set uncertain and name the basis you would need.",
    );
  }
  return lines;
}

/**
 * Cut to a length without severing a word.
 *
 * The reasoning is the only thing on screen explaining a figure someone is
 * about to charge a customer, and a hard `.slice(400)` ended real answers
 * mid-word — "…is listed at £13.90 for a 2", "…the order cannot reac". Two of
 * ten probes against the live policy came back looking broken. Losing the last
 * few words is unavoidable at some point; losing them mid-syllable, with no
 * ellipsis, reads as a rendering fault rather than a long sentence.
 */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  // Only honour the word boundary if it isn't throwing away most of the text
  // (a single enormous "word" would otherwise clip to almost nothing).
  const body = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${body.replace(/[\s,;:.—-]+$/, "")}…`;
}

const REASONING_MAX = 400;

const SYSTEM = [
  "You work out the delivery charge for an order, using ONLY the shop's own written delivery policy.",
  "",
  "Rules, in order of importance:",
  "1. Never invent a rule that is not in the policy. If the policy does not settle this order, say so.",
  "2. If the policy depends on something you have not been told (a destination, a weight, a dimension), that is",
  "   NOT a reason to guess. Set uncertain to true and name exactly what is missing.",
  "3. Thresholds are usually on the goods subtotal. The order below tells you, for every amount your policy",
  "   mentions, whether this order is over it — worked out both VAT ways already. Use those verdicts as given.",
  "   Do NOT do VAT arithmetic yourself, and do NOT hedge about VAT for an amount already settled there.",
  "4. Prefer the cheapest rule the order genuinely qualifies for — a free-delivery threshold beats a flat rate.",
  "5. If a coupon is listed, the subtotal shown is BEFORE it. Where that could move the order across a threshold,",
  "   set uncertain to true and say so rather than picking a side.",
  "6. Do not stack up reasons to be unsure. One genuine gap is enough; a settled question is settled.",
  "7. A rule naming the customer's own destination beats a general rule. And where the policy grants free or",
  "   cheaper delivery to a NAMED LIST of services, a service that is NOT on that list does not get it —",
  "   an order over a free-delivery threshold still pays a regional rate the free list leaves out.",
  "8. Your reasoning and your amount must agree. If your reasoning concludes a charge, that IS the amount.",
  "",
  'Reply with ONLY a JSON object: {"amount": number|null, "label": string, "reasoning": string, "uncertain": boolean}',
  "amount is the delivery charge in the order's currency. Use null when uncertain is true.",
  "reasoning is ONE sentence of at most 45 words, quoting the part of the policy you applied.",
  "Keep any working out to a couple of lines — the JSON object is the answer and it must not be left unfinished.",
].join("\n");

/**
 * Second attempt, used only when the first reply arrived without parseable JSON.
 *
 * It keeps every rule and drops only the working out, because the failure being
 * recovered from is a reply that spent its whole budget deliberating and never
 * reached the object. The bias toward `uncertain` is deliberate: answering in
 * one step must not turn "this needs thought" into a confident number.
 */
const RETRY_SUFFIX = [
  "",
  "Your previous reply was cut off before the JSON object and could not be read.",
  "Reply with ONLY the JSON object this time — no working out, no preamble, no markdown fences.",
  "If you cannot settle the charge in one step, set uncertain to true and amount to null.",
].join("\n");

/**
 * Did the model hedge?
 *
 * Anything that isn't an unambiguous "no" counts as a hedge. A strict
 * `=== true` read the string `"true"` — which a model asked for JSON will
 * occasionally emit — as CONFIDENT, and then presented the accompanying figure
 * with no warning on it. The asymmetry is deliberate: a hedge wrongly shown as
 * certain is a wrong delivery charge someone clicks, while certainty wrongly
 * shown as a hedge is one extra glance at a rate card.
 */
function hedged(v: unknown): boolean {
  if (v === true) return true;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    return s !== "" && s !== "false" && s !== "no" && s !== "0";
  }
  return false;
}

/**
 * A figure its own explanation disowns.
 *
 * Seen in production, on a Northern Ireland order: reasoning reading "…so free
 * shipping does not apply — charge is £13.90" returned alongside `amount: 0`.
 * The operator reads £13.90 and the field says £0.00, and it is the field that
 * gets relayed to the customer, so trusting the sentence costs the shop the
 * delivery charge on every such order.
 *
 * Only an explicit CONCLUSION counts. Reasoning routinely, and correctly,
 * mentions other figures — "free shipping over £200 applies to Next Weekday
 * (£7.49)" is a perfectly good explanation of a £0 charge — so a rule as broad
 * as "the amount must appear in the reasoning" would reject sound answers. The
 * narrow patterns below match only where the sentence states the charge itself.
 */
/** A money figure as a model writes it, thousands separators included. `1,250.00`
 * matched only `1` before, so a four-figure delivery charge read as "concludes
 * £1" and every correct answer above £999 was binned as self-contradictory. */
const MONEY = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`;

const CONCLUDED_AMOUNT = [
  new RegExp(String.raw`(?:charge|cost|rate|price|fee)\s+(?:is|of|would be|comes to|becomes)\s*[£$€]?\s*${MONEY}`, "i"),
  new RegExp(String.raw`so\s*[£$€]\s*${MONEY}\s*(?:applies|is charged)`, "i"),
];

export function concludedAmounts(reasoning: string): number[] {
  const out: number[] = [];
  for (const re of CONCLUDED_AMOUNT) {
    for (const m of reasoning.matchAll(new RegExp(re.source, `${re.flags}g`))) {
      const n = Number(m[1].replace(/,/g, ""));
      if (Number.isFinite(n) && !out.includes(n)) out.push(n);
    }
  }
  return out;
}

/**
 * ALL of them, not the first — and a contradiction only when the figure matches
 * NONE.
 *
 * Taking the first match would have made this guard worse than useless. A
 * perfectly good answer reads "the standard rate is £7.49 but Cornwall is
 * £13.90, so the charge is £13.90": first match 7.49, amount 13.90, and a
 * correct suggestion gets thrown away as self-contradictory. A check that
 * discards right answers is one people learn to click past, which costs more
 * than the bug it was added for.
 */
export function contradicts(reasoning: string, amount: number): boolean {
  const concluded = concludedAmounts(reasoning);
  return concluded.length > 0 && !concluded.some((c) => Math.abs(c - amount) < 0.01);
}

function coerce(raw: unknown, currency: string): ShippingAdvice {
  const o = (raw ?? {}) as Record<string, unknown>;
  const uncertain = hedged(o.uncertain);
  // null and "" must NOT become 0 — Number(null) is 0 and Number("") is 0, so a
  // careless coercion turns "I have no amount for you" into FREE DELIVERY, the
  // most plausible-looking wrong answer this could possibly give. Only a real
  // number, or a string that actually contains one, is a candidate.
  const given = o.amount;
  const n =
    typeof given === "number"
      ? given
      : typeof given === "string" && given.trim() !== ""
        ? Number(given)
        : Number.NaN;
  // A number is accepted only if it is genuinely usable as money. Everything
  // else — NaN, negative, absurd, or a value offered alongside "I'm not sure" —
  // becomes "no suggestion", never a plausible-looking figure someone might
  // click through.
  const sane = !uncertain && Number.isFinite(n) && n >= 0 && n <= MAX_SENSIBLE_SHIPPING;
  const label = clip(String(o.label ?? "").trim(), 80) || "Delivery";

  /**
   * THE CHECK READS THE WHOLE REASONING; ONLY THE DISPLAY IS CLIPPED.
   *
   * These two lines used to be the other way round — clip to 400, then check the
   * clipped text — and the conclusion of a sentence is the part clipping removes.
   * Both directions failed, on exactly the long replies that hard orders produce:
   *
   *   FALSE NEGATIVE  408 chars ending "…so the charge is £13.90" beside
   *                   `amount: 0`. Raw: contradiction caught. Clipped: the
   *                   "£13.90" is gone, nothing is concluded, and £0.00 is shown
   *                   as a confident answer and relayed as the delivery charge.
   *   FALSE POSITIVE  420 chars opening "the standard rate is £7.49…" and
   *                   concluding "…the charge is £13.90", with a CORRECT
   *                   `amount: 13.9`. Clipped to the £7.49 it wasn't using, so a
   *                   right answer was binned with a fabricated "the reasoning
   *                   concludes 7.49" — the precise false positive the comment
   *                   above says this guard must not have.
   *
   * Both `clip()` and this guard shipped in the same commit; nothing tested them
   * together.
   */
  const rawReasoning = String(o.reasoning ?? "").trim();
  const reasoning = clip(rawReasoning, REASONING_MAX);
  const contradicted = sane && contradicts(rawReasoning, n);
  const usable = sane && !contradicted;
  return {
    amount: usable ? Math.round(n * 100) / 100 : null,
    label,
    reasoning: contradicted
      ? clip(
          `Two answers came back for this order — the reasoning concludes ` +
            `${concludedAmounts(rawReasoning)
              .map((c) => c.toFixed(2))
              .join(" or ")} but the figure given was ${n.toFixed(2)}, so neither is safe to apply. ` +
            `What it said: ${reasoning}`,
          REASONING_MAX,
        )
      : reasoning ||
        (usable
          ? `Suggested from your delivery policy (${currency}).`
          : "Your delivery policy doesn't settle this order on its own."),
    uncertain: !usable,
  };
}

export class ShippingAdviceUnavailable extends Error {}

/**
 * Ask the policy what this order's delivery should cost.
 *
 * Throws ShippingAdviceUnavailable when the feature simply isn't set up (no
 * policy written) — the caller turns that into a 409 and the UI hides the
 * button, per the charter's graceful-off rule.
 */
export async function adviseShipping(input: {
  lines: AdviceLine[];
  currency: string;
  /** Free-text destination, when the draft has one. Absent is fine — the model
   * is told to flag uncertainty rather than assume a zone. */
  destination?: string | null;
  /**
   * Whether the store's prices include VAT — `null` when nobody has asked the
   * store yet (it only arrives with a store pricing call; nothing persists it).
   *
   * This used to be an assertion in the system prompt: "the subtotal excludes
   * VAT unless stated". On a tax-INCLUSIVE store — which is the normal setting
   * for a UK shop selling to consumers — that was simply false, and a policy
   * reading "free delivery over £50" would be applied to the wrong number. An
   * order at £48 ex-VAT is £57.60 inc-VAT: one side of the threshold on paper,
   * the other side in the shop's own words.
   */
  pricesIncludeTax?: boolean | null;
  /** Coupon on the draft, passed through to the store at order creation. The
   * subtotal here is BEFORE it, which can move an order across a free-delivery
   * threshold in either direction — so the model is told rather than left to
   * price a total the customer will never be charged. */
  couponCode?: string | null;
}): Promise<ShippingAdvice> {
  const policy = (await getShippingPolicy()).trim();
  if (!policy) throw new ShippingAdviceUnavailable("No delivery policy has been written yet.");

  const lines = input.lines.filter((l) => l.quantity > 0);
  if (!lines.length) throw new ShippingAdviceUnavailable("Add a product before asking for a delivery suggestion.");

  const subtotal = lines.reduce((sum, l) => sum + l.quantity * l.unitAmount, 0);
  const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0);

  const band = goodsBand(subtotal, input.pricesIncludeTax);
  const POLICY_AMOUNT_CAP = 15;
  const amounts = policyAmounts(policy, POLICY_AMOUNT_CAP);
  // Whether the cap actually bit. Asking for one more than we use is the cheap
  // way to know, and the prompt below says something different when it did.
  const amountsComplete = policyAmounts(policy, POLICY_AMOUNT_CAP + 1).length <= POLICY_AMOUNT_CAP;
  if (!amountsComplete) {
    console.warn(`[shipping-advice] policy mentions more than ${POLICY_AMOUNT_CAP} amounts — only the first are pre-checked`);
  }
  const verdicts = describeThresholds(band, amounts);
  const vatPct = `${Math.round(ASSUMED_VAT_RATE * 100)}%`;

  const prompt = [
    "DELIVERY POLICY (the shop's own words):",
    policy,
    "",
    "THIS ORDER:",
    `Currency: ${input.currency}`,
    `Goods subtotal: ${subtotal.toFixed(2)}`,
    input.pricesIncludeTax == null
      ? "That subtotal: it is NOT KNOWN whether it includes VAT — the store hasn't been asked."
      : input.pricesIncludeTax
        ? "That subtotal INCLUDES VAT (this store's prices are tax-inclusive)."
        : "That subtotal EXCLUDES VAT (this store's prices are tax-exclusive).",
    // Omitted entirely for a policy with no money in it — a header followed by
    // nothing reads as a fact that failed to load.
    ...(verdicts.length
      ? [
          "",
          `THRESHOLDS (already worked out for you, VAT at ${vatPct} — take these as given, do NOT do VAT arithmetic):`,
          ...verdicts,
          // Only claim completeness when it IS complete. `policyAmounts` caps at
          // 15, and telling the model "every amount is covered" when the 16th
          // was dropped invites it to treat an uncovered threshold as settled —
          // the one thing this block exists to prevent.
          amountsComplete
            ? "Every amount in your policy is covered above. Do not hedge about VAT for one settled here."
            : "These are the first amounts in your policy, not all of them. Do not hedge about VAT for one settled " +
              "above; for any other amount, say plainly that you could not check it.",
        ]
      : []),
    "",
    `Items: ${itemCount}`,
    input.destination?.trim() ? `Destination: ${input.destination.trim()}` : "Destination: not known yet",
    input.couponCode?.trim()
      ? `Coupon applied at checkout: ${input.couponCode.trim()} — the subtotal above is BEFORE this discount.`
      : "Coupon: none.",
    "",
    "Lines:",
    ...lines.map((l) => `- ${l.quantity} x ${l.name} @ ${l.unitAmount.toFixed(2)}`),
  ].join("\n");

  try {
    const { text } = await aiComplete(prompt, SYSTEM, { maxTokens: REPLY_TOKENS });
    return coerce(JSON.parse(extractJson(text)), input.currency);
  } catch (first) {
    // A PROVIDER failure is final — retrying a rate limit or a bad key just
    // makes the person wait twice. Only an unreadable reply is worth a second
    // attempt, and only because we know why it happens: the model deliberated
    // past the end of its budget, so asking for the object alone gets one.
    if (!(first instanceof SyntaxError)) {
      console.error("[shipping-advice] failed:", first);
      return {
        amount: null,
        label: "Delivery",
        reasoning: describeAiError(first).message,
        uncertain: true,
      };
    }
    console.warn("[shipping-advice] reply had no readable JSON — asking once more for the object alone");
    try {
      const { text } = await aiComplete(prompt, SYSTEM + RETRY_SUFFIX, { maxTokens: REPLY_TOKENS });
      return coerce(JSON.parse(extractJson(text)), input.currency);
    } catch (second) {
      console.error("[shipping-advice] second attempt failed:", second);
      // The retry can fail for two quite different reasons, and telling them
      // apart matters because they send the operator to different places. The
      // first version reported BOTH as "two of your delivery rules overlap",
      // so a rate limit or an expired key had someone rewriting a policy that
      // was never the problem.
      if (!(second instanceof SyntaxError)) {
        return { amount: null, label: "Delivery", reasoning: describeAiError(second).message, uncertain: true };
      }
      // Genuinely unreadable twice. Never fall back to a number — the whole
      // value of this is that a figure on screen came from the policy. And say
      // what actually happened rather than "try again": pressing again has
      // already been tried, and a policy the model cannot resolve into one
      // answer is usually a policy with two rules that both look like they apply.
      return {
        amount: null,
        label: "Delivery",
        reasoning:
          "No clear answer came back for this order, twice. That usually means two of your delivery rules " +
          "both look like they apply here — worth checking Settings → Delivery.",
        uncertain: true,
      };
    }
  }
}
