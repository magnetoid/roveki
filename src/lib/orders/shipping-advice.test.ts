import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * The delivery-charge advisor reads the shop's own written rules and suggests a
 * number. That number, once accepted, is relayed verbatim as the customer's
 * delivery charge — so the rule here is that a figure only ever survives if it
 * is genuinely usable as money.
 *
 * A model can and will return "£12.50", -5, 1e9, NaN, or a confident amount
 * alongside "I'm not sure". Every one of those must become "no suggestion", not
 * a plausible-looking figure someone clicks past. These tests exist because the
 * failure mode is silent: a wrong delivery price looks exactly like a right one
 * until the customer is charged.
 */

let advise: typeof import("./shipping-advice");
let settings: typeof import("@/lib/settings");
let aiSummary: typeof import("@/lib/crm/ai-summary");

const POLICY = "Free delivery over £250. Under that, £8.95 mainland UK.";
const LINES = [{ name: "Serum", quantity: 2, unitAmount: 40 }];

/** Replace the model call with a canned reply. */
function reply(text: string) {
  aiSummary.__setAiComplete(async () => ({ text, model: "test" }));
}

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
  aiSummary = await import("@/lib/crm/ai-summary");
  advise = await import("./shipping-advice");
});
after(async () => {
  aiSummary.__resetAiComplete();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.setShippingPolicy(POLICY);
});

const ask = () => advise.adviseShipping({ lines: LINES, currency: "GBP" });

test("a clean suggestion comes back with its reasoning", async () => {
  reply(JSON.stringify({ amount: 8.95, label: "Mainland UK", reasoning: "Under £250, so £8.95.", uncertain: false }));
  const r = await ask();
  assert.equal(r.amount, 8.95);
  assert.equal(r.label, "Mainland UK");
  assert.equal(r.uncertain, false);
  assert.match(r.reasoning, /8\.95/);
});

test("an amount offered alongside 'uncertain' is DISCARDED", async () => {
  // The dangerous case: a confident-looking number attached to a hedge. If the
  // model isn't sure, there is no number — showing one invites a click.
  reply(JSON.stringify({ amount: 8.95, label: "Guess", reasoning: "No postcode given.", uncertain: true }));
  const r = await ask();
  assert.equal(r.amount, null);
  assert.equal(r.uncertain, true);
  assert.match(r.reasoning, /postcode/);
});

test("nonsense amounts never reach the operator", async () => {
  // `null` and `""` are the ones that bite: Number(null) and Number("") are both
  // 0, so a careless coercion turns "no amount" into FREE DELIVERY — a wrong
  // answer that looks entirely reasonable on screen and costs the shop the whole
  // delivery charge. This caught exactly that in the first version.
  for (const amount of [-5, Number.NaN, 1e9, "12.50 quid", null, undefined, "", "   ", {}, []]) {
    reply(JSON.stringify({ amount, label: "X", reasoning: "r", uncertain: false }));
    const r = await ask();
    assert.equal(r.amount, null, `amount ${JSON.stringify(amount)} must not survive`);
    assert.equal(r.uncertain, true);
  }
});

test("a numeric string that IS a clean amount is accepted", async () => {
  // Models emit "8.95" as often as 8.95, and rejecting that would make the
  // feature look broken at random. It still has to pass every other check.
  reply(JSON.stringify({ amount: "8.95", label: "Mainland", reasoning: "r", uncertain: false }));
  const r = await ask();
  assert.equal(r.amount, 8.95);
  assert.equal(r.uncertain, false);
});

test("free delivery (zero) is a real answer, not a missing one", async () => {
  // £0 is the single most common outcome of a threshold rule. Treating zero as
  // falsy here would break the most-used path.
  reply(JSON.stringify({ amount: 0, label: "Free delivery", reasoning: "Over £250.", uncertain: false }));
  const r = await ask();
  assert.equal(r.amount, 0);
  assert.equal(r.uncertain, false);
  assert.equal(r.label, "Free delivery");
});

test("amounts are rounded to whole pence", async () => {
  reply(JSON.stringify({ amount: 8.9512345, label: "X", reasoning: "r", uncertain: false }));
  assert.equal((await ask()).amount, 8.95);
});

test("unparseable model output degrades to no suggestion, never to a number", async () => {
  reply("I think it's about eight pounds ninety-five, hope that helps!");
  const r = await ask();
  assert.equal(r.amount, null);
  assert.equal(r.uncertain, true);
});

test("a provider failure is reported in words a person can act on", async () => {
  aiSummary.__setAiComplete(async () => {
    throw new Error("Failed after 3 attempts. Last error: Free tier requests on this model are rate-limited.");
  });
  const r = await ask();
  assert.equal(r.amount, null);
  assert.match(r.reasoning, /credit/i, "not the raw SDK string");
  assert.doesNotMatch(r.reasoning, /Failed after 3 attempts/);
});

test("with no policy written the feature reports itself unavailable", async () => {
  await settings.setShippingPolicy("");
  await assert.rejects(() => ask(), advise.ShippingAdviceUnavailable);
});

test("with no lines there is nothing to advise on", async () => {
  await assert.rejects(
    () => advise.adviseShipping({ lines: [], currency: "GBP" }),
    advise.ShippingAdviceUnavailable,
  );
});

test("the policy and the order's own figures both reach the model", async () => {
  // If the subtotal didn't reach the prompt, a threshold rule could not be
  // applied and every answer would be a guess dressed as a calculation.
  let seen = "";
  aiSummary.__setAiComplete(async (prompt: string) => {
    seen = prompt;
    return { text: JSON.stringify({ amount: 0, label: "Free", reasoning: "r", uncertain: false }), model: "t" };
  });
  await advise.adviseShipping({ lines: LINES, currency: "GBP", destination: "London, SW1A 1AA" });
  assert.match(seen, /Free delivery over £250/, "the shop's own rules");
  assert.match(seen, /80\.00/, "the goods subtotal (2 x 40)");
  assert.match(seen, /London, SW1A 1AA/, "the destination when known");
});

test("an unknown destination is stated as unknown, not omitted", async () => {
  // Silence would let the model assume a zone. It has to see that the fact is
  // missing so it can say so.
  let seen = "";
  aiSummary.__setAiComplete(async (prompt: string) => {
    seen = prompt;
    return { text: JSON.stringify({ amount: null, label: "X", reasoning: "r", uncertain: true }), model: "t" };
  });
  await advise.adviseShipping({ lines: LINES, currency: "GBP" });
  assert.match(seen, /Destination: not known yet/);
});

/** Capture the prompt a given call produces. */
async function promptFor(input: Parameters<typeof advise.adviseShipping>[0]): Promise<string> {
  let seen = "";
  aiSummary.__setAiComplete(async (prompt: string) => {
    seen = prompt;
    return { text: JSON.stringify({ amount: 0, label: "X", reasoning: "r", uncertain: false }), model: "t" };
  });
  await advise.adviseShipping(input);
  return seen;
}

test("a stringified hedge is still a hedge", async () => {
  // Asked for JSON, a model will sometimes answer `"uncertain": "true"`. A strict
  // === true read that as CONFIDENT and handed the operator the accompanying
  // figure with no warning on it — the one shape of wrong answer this whole
  // module exists to prevent, arriving through a quoting accident.
  for (const flag of ["true", "TRUE", " yes ", "Yes"]) {
    reply(JSON.stringify({ amount: 8.95, label: "X", reasoning: "r", uncertain: flag }));
    const r = await advise.adviseShipping({ lines: LINES, currency: "GBP" });
    assert.equal(r.amount, null, `uncertain: ${JSON.stringify(flag)} must suppress the figure`);
    assert.equal(r.uncertain, true);
  }
  // But an explicit negative, in either form, still means confident — otherwise
  // the feature would never produce an answer at all.
  for (const flag of [false, "false", "no", ""]) {
    reply(JSON.stringify({ amount: 8.95, label: "X", reasoning: "r", uncertain: flag }));
    assert.equal((await advise.adviseShipping({ lines: LINES, currency: "GBP" })).amount, 8.95);
  }
});

test("the VAT basis is stated as fact when known and as UNKNOWN when not", async () => {
  // The prompt used to assert "the subtotal excludes VAT unless stated". On a
  // tax-inclusive store — the normal setting for a UK shop selling to consumers
  // — that is false, and "free delivery over £250" then gets applied to a number
  // the shop never quotes. £240 ex-VAT is £288 inc-VAT: opposite sides of the
  // threshold, and the wrong side is a delivery charge on an order entitled to
  // free delivery.
  assert.match(await promptFor({ lines: LINES, currency: "GBP", pricesIncludeTax: true }), /subtotal INCLUDES VAT/);
  assert.match(await promptFor({ lines: LINES, currency: "GBP", pricesIncludeTax: false }), /subtotal EXCLUDES VAT/);

  // Nothing persists the store's tax setting — it only arrives with a store
  // pricing call — so "we don't know" is a real and common state. It must be
  // said out loud rather than defaulted, because a default is an assertion.
  const unknown = await promptFor({ lines: LINES, currency: "GBP" });
  assert.match(unknown, /NOT KNOWN whether it includes VAT/);
  assert.doesNotMatch(unknown, /subtotal (INCLUDES|EXCLUDES) VAT/);
});

test("a coupon on the draft is disclosed, and its absence stated", async () => {
  // The subtotal is computed from the draft's own lines, before any discount.
  // A £260 basket with a 20% coupon is £208 at checkout — under a £250
  // free-delivery threshold — so an advisor that never hears about the coupon
  // gives away delivery the shop's own rules would have charged for.
  const withCoupon = await promptFor({ lines: LINES, currency: "GBP", couponCode: "SPRING20" });
  assert.match(withCoupon, /SPRING20/);
  assert.match(withCoupon, /BEFORE this discount/);
  assert.match(await promptFor({ lines: LINES, currency: "GBP" }), /Coupon: none/);
});

/* ------------------------------------------------------------------ */
/* The reply has to actually arrive                                    */
/* ------------------------------------------------------------------ */

/**
 * WHAT THESE COVER, AND HOW IT WAS FOUND.
 *
 * The advisor was run against the shop's REAL delivery policy — the one in
 * Settings → Delivery — across ten orders chosen to sit on its awkward edges.
 * Two things broke, and neither looked like a bug from the inside:
 *
 *   1. On a Scottish Highlands order, FIVE OF SIX presses returned nothing at
 *      all. The policy lists both "Scottish Highlands (2 Day Service) - £13.90"
 *      and "Scotland 2 Day Service - £7.49" (free-shipping eligible), so the
 *      model deliberated — and 400 output tokens ran out mid-object, ending
 *      `"reasoning": "The policy` with no closing brace. The operator was told
 *      "Couldn't read the suggestion back — try again", which could not help:
 *      the next press deliberates just as long. The failure was concentrated on
 *      exactly the orders a person needs help with.
 *
 *   2. Most of those tokens went on VAT arithmetic the model did NOT need to
 *      do and kept getting muddled by — recomputing £250 ÷ 1.2 three times in
 *      one reply. On a £250 order against a £200 threshold the basis cannot
 *      change the answer, yet a Northern Ireland order came back "uncertain —
 *      VAT basis unknown" while the identical Isle of Man and Cornwall orders
 *      answered £13.90. Same class of order, different answers.
 *
 * So the arithmetic is now done here, deterministically, and handed over as a
 * conclusion. The model compares a threshold to a range; it does not compute one.
 */

test("the VAT band is arithmetic, not a judgement call", () => {
  // Inclusive: the two figures a threshold could mean are £100 and £120... no —
  // £120 as quoted, and £100 once VAT comes off it.
  assert.deepEqual(advise.goodsBand(120, true), { low: 100, high: 120 });
  // Exclusive: £100 as quoted, £120 once VAT goes on.
  assert.deepEqual(advise.goodsBand(100, false), { low: 100, high: 120 });
  // Unknown: it is one of those two cases, so the union of both.
  assert.deepEqual(advise.goodsBand(120, null), { low: 100, high: 144 });
  assert.deepEqual(advise.goodsBand(120, undefined), { low: 100, high: 144 });
  // Zero is a real subtotal (an all-freebies quote) and must not produce NaN.
  assert.deepEqual(advise.goodsBand(0, null), { low: 0, high: 0 });
});

test("policy amounts are read off the policy — and clock times are not money", () => {
  // The real policy says "Cut off 3pm for this service" and "Delivery By
  // 10.30am". Treating those as prices would have the advisor solemnly report
  // that the order is over £3.
  const amounts = advise.policyAmounts(
    "Free over £200. Next Weekday £7.49, by 10.30am £18.49. Cut off 3pm. Islands £13.90. Bulk £1,250.00.",
  );
  assert.deepEqual(amounts, [7.49, 13.9, 18.49, 200, 1250], "sorted, deduped, thousands separator handled");
  assert.equal(advise.policyAmounts("Free delivery, everywhere, always.").length, 0);
});

test("over/not-over is decided here, not by the model", () => {
  const band = advise.goodsBand(250, null); // 208.33 – 300.00
  assert.equal(advise.isOver(band, 200), "yes", "£250 clears £200 on every basis");
  assert.equal(advise.isOver(band, 500), "no");
  assert.equal(advise.isOver(band, 250), "depends", "sits inside the band");
  // "over" means strictly over, because that is how the policy is written:
  // "free shipping on all orders OVER £200" does not include exactly £200.
  const exact = { low: 200, high: 200 };
  assert.equal(advise.isOver(exact, 200), "no", "exactly £200 is not over £200");
});

test("THE £250 CASE: an amount the VAT basis cannot reach is handed over as settled", async () => {
  // The live regression, twice over. First the model burned its whole budget on
  // VAT arithmetic; then, given a RANGE to compare against, it wrote "the £200
  // threshold is in the undecided range (208.33–300.00)" — false — and turned a
  // correct £13.90 Cornwall answer into a shrug. It is no longer asked to
  // compare anything: the verdict per amount arrives finished.
  await settings.setShippingPolicy("Free over £200. Otherwise £7.49. Islands £13.90.");
  const seen = await promptFor({ lines: [{ name: "Serum", quantity: 1, unitAmount: 250 }], currency: "GBP" });
  assert.match(seen, /This order IS over 7\.49, 13\.90, 200\.00 — on every VAT basis/);
  assert.doesNotMatch(seen, /DEPENDS on the VAT basis/, "nothing here is genuinely open");
  assert.match(seen, /do NOT do VAT arithmetic/i);
});

test("an amount the basis genuinely straddles is left open, by name", async () => {
  // The other half of the contract. £180 ex-VAT is £216 inc-VAT, so £200 really
  // is undecided and the policy never says which basis it means. Declaring that
  // settled either way is the expensive mistake.
  await settings.setShippingPolicy("Free over £200. Otherwise £7.49.");
  const seen = await promptFor({
    lines: [{ name: "Serum", quantity: 1, unitAmount: 180 }],
    currency: "GBP",
    pricesIncludeTax: false,
  });
  assert.match(seen, /This order IS over 7\.49 — on every VAT basis/);
  assert.match(seen, /Whether it is over 200\.00 DEPENDS on the VAT basis/);
});

test("a policy with no money in it gets no threshold section at all", async () => {
  // A heading followed by nothing reads as a fact that failed to load, which is
  // worse than silence.
  await settings.setShippingPolicy("We deliver free anywhere in the UK, next day.");
  const seen = await promptFor({ lines: LINES, currency: "GBP" });
  assert.doesNotMatch(seen, /THRESHOLDS/);
});

test("a cut-off reply is asked once more for the object alone, and that answer is used", async () => {
  // The exact production failure: prose, then a JSON object that stops
  // mid-string because the budget ran out. One retry recovers it.
  const systems: string[] = [];
  let call = 0;
  aiSummary.__setAiComplete(async (_p: string, system: string) => {
    systems.push(system);
    call += 1;
    return call === 1
      ? { text: 'I need to consider the destination.\n\n```json\n{\n  "amount": null,\n  "reasoning": "The policy', model: "t" }
      : { text: JSON.stringify({ amount: 13.9, label: "Highlands", reasoning: "2 Day Service.", uncertain: false }), model: "t" };
  });
  const r = await ask();
  assert.equal(call, 2, "one retry, not none and not a loop");
  assert.equal(r.amount, 13.9, "the second answer is the answer");
  assert.equal(r.uncertain, false);
  assert.match(systems[1], /ONLY the JSON object/, "the retry drops the working out");
  assert.match(systems[1], /set uncertain to true/, "…without inviting a guess");
  assert.doesNotMatch(systems[0], /previous reply was cut off/, "the first attempt is unchanged");
});

test("a provider failure is NOT retried — waiting twice helps nobody", async () => {
  // Only an unreadable reply is worth a second attempt, because we know why it
  // happens. A rate limit or a bad key will fail identically and just doubles
  // how long the operator stares at a spinner.
  let call = 0;
  aiSummary.__setAiComplete(async () => {
    call += 1;
    throw new Error("529 overloaded");
  });
  const r = await ask();
  assert.equal(call, 1);
  assert.equal(r.amount, null);
  assert.equal(r.uncertain, true);
});

test("unreadable twice says what is actually wrong, not 'try again'", async () => {
  // "Try again" was false advice — the operator had already tried again. When a
  // policy cannot be resolved into one answer it is usually because two of its
  // rules both look like they apply, which is a thing a person can go and fix.
  let call = 0;
  aiSummary.__setAiComplete(async () => {
    call += 1;
    return { text: "I need to consider the destination and the threshold", model: "t" };
  });
  const r = await ask();
  assert.equal(call, 2, "two attempts, then stop");
  assert.equal(r.amount, null, "never a number");
  assert.equal(r.uncertain, true);
  assert.match(r.reasoning, /Settings → Delivery/, "points at the thing to fix");
  assert.doesNotMatch(r.reasoning, /try again/i);
});

test("the reply budget stays big enough to hold a finished answer", () => {
  // Measured, not guessed: at 400 the real policy produced a complete object in
  // 1 of 6 presses on a Scottish Highlands order. Dropping back near that
  // number reintroduces a failure that presents as flakiness rather than as a
  // bug, which is why it survived a review the first time.
  assert.ok(
    advise.REPLY_TOKENS >= 1_000,
    `the reply budget is ${advise.REPLY_TOKENS} tokens — the model writes its working out first, and 400 lost the JSON`,
  );
});

/* ------------------------------------------------------------------ */
/* Reasoning is the only explanation of a figure someone will charge   */
/* ------------------------------------------------------------------ */

test("a long reason is cut at a word, with an ellipsis", () => {
  // Real answers against the live policy ended "…is listed at £13.90 for a 2"
  // and "…the order cannot reac". On a screen where the next click sets a
  // customer's delivery charge, that reads as a broken page, not a long sentence.
  const long = "The destination is Cornwall which the policy assigns to the two day service ".repeat(10);
  const out = advise.clip(long, 400);
  assert.ok(out.length <= 400, `clipped to ${out.length}`);
  assert.ok(out.endsWith("…"), "says it was cut");
  // The real invariant, which cannot be read off the last character: what
  // survives must be a prefix of the original that ENDS where a word ends.
  const body = out.slice(0, -1);
  assert.ok(long.startsWith(body), "it is the beginning of what the model said");
  assert.match(
    long.slice(body.length, body.length + 1),
    /[\s.,;:—-]/,
    `cut mid-word: "…${body.slice(-14)}" is followed by "${long.slice(body.length, body.length + 1)}"`,
  );

  // Short text is returned untouched — no stray ellipsis on a normal answer.
  assert.equal(advise.clip("Free over £200.", 400), "Free over £200.");
  assert.equal(advise.clip("", 400), "");

  // A single enormous token has no word boundary to honour; it still has to be
  // cut rather than returned whole or reduced to almost nothing.
  const wall = "x".repeat(900);
  const cut = advise.clip(wall, 400);
  assert.ok(cut.length <= 400 && cut.length > 300, `got ${cut.length}`);
});

test("an over-long reason from the model arrives clipped, not severed", async () => {
  const reason = "Cornwall is listed at £13.90 for a two day service and is not among the four ".repeat(8);
  reply(JSON.stringify({ amount: 13.9, label: "Cornwall", reasoning: reason, uncertain: false }));
  const r = await ask();
  assert.ok(r.reasoning.length <= 400);
  assert.ok(r.reasoning.endsWith("…"));
  assert.equal(r.amount, 13.9, "clipping the explanation must not disturb the figure");
});

/* ------------------------------------------------------------------ */
/* The number and the sentence next to it must be the same answer      */
/* ------------------------------------------------------------------ */

test("A FIGURE ITS OWN REASONING DISOWNS IS NOT AN ANSWER", async () => {
  // Straight from production, on a £250 Northern Ireland order: reasoning that
  // walked all the way to "so free shipping does not apply — charge is £13.90",
  // returned with `amount: 0`. On screen the operator reads £13.90 and the field
  // holds £0.00, and it is the FIELD that becomes the customer's delivery
  // charge. Trusting the sentence costs the shop £13.90 every time.
  reply(
    JSON.stringify({
      amount: 0,
      label: "Northern Ireland",
      reasoning: "Belfast is Northern Ireland, not on the free list, so free shipping does not apply — charge is £13.90.",
      uncertain: false,
    }),
  );
  const r = await ask();
  assert.equal(r.amount, null, "neither figure may be applied");
  assert.equal(r.uncertain, true);
  assert.match(r.reasoning, /13\.90/, "says what the reasoning concluded");
  assert.match(r.reasoning, /0\.00/, "…and what the figure was");
  assert.ok(r.reasoning.length <= 400, "still fits the panel");
});

test("agreeing answers are left alone, including the ones that mention other prices", () => {
  // The reason this guard is narrow. A correct £0 answer routinely cites the
  // threshold and the service it would otherwise have cost — "free over £200,
  // which would have been Next Weekday at £7.49" — and a rule as blunt as "the
  // amount must appear in the reasoning" would throw away good answers, which
  // is how a safety check becomes the thing people learn to ignore.
  assert.deepEqual(
    advise.concludedAmounts(
      "Free shipping over £200 applies to Next Weekday Delivery (£7.49); this order is over £200.",
    ),
    [],
    "mentioning prices is not concluding one",
  );
  assert.deepEqual(advise.concludedAmounts("Cornwall is a 2 Day Service at £13.90 and is not on the free list."), []);
  // But an explicit conclusion is caught in the shapes models actually write.
  assert.deepEqual(advise.concludedAmounts("…so free shipping does not apply — charge is £13.90."), [13.9]);
  assert.deepEqual(advise.concludedAmounts("The cost would be £7.49 for this address."), [7.49]);
  assert.deepEqual(advise.concludedAmounts("Rate is 18.49 on this service."), [18.49]);

  // THE FALSE POSITIVE THIS GUARD MUST NOT HAVE. A correct answer often walks
  // past the rate it is NOT using on the way to the one it is. Reading only the
  // first figure would flag it and bin a right answer.
  const bothRates = "The standard rate is £7.49 but Cornwall is regional, so the charge is £13.90.";
  assert.deepEqual(advise.concludedAmounts(bothRates), [7.49, 13.9]);
  assert.equal(advise.contradicts(bothRates, 13.9), false, "the amount is one of the figures concluded");
  assert.equal(advise.contradicts(bothRates, 0), true, "…but zero is neither of them");
  assert.equal(advise.contradicts("No figure is concluded here at all.", 13.9), false);
});

test("a conclusion that AGREES with the figure passes through untouched", async () => {
  reply(
    JSON.stringify({
      amount: 13.9,
      label: "Cornwall",
      reasoning: "Cornwall is excluded from the free list, so the charge is £13.90.",
      uncertain: false,
    }),
  );
  const r = await ask();
  assert.equal(r.amount, 13.9);
  assert.equal(r.uncertain, false);
  assert.doesNotMatch(r.reasoning, /Two answers/);
});

test("the contradiction check cannot fire on an answer that has no figure", async () => {
  // An uncertain reply legitimately explains what the charge WOULD be — "if the
  // coupon takes it under £200 the charge would be £7.49". There is no figure to
  // contradict, and flagging it would turn every honest hedge into an error.
  reply(
    JSON.stringify({
      amount: null,
      label: "Coupon",
      reasoning: "If SAVE20 takes this under £200 the charge would be £7.49 for Next Weekday Delivery.",
      uncertain: true,
    }),
  );
  const r = await ask();
  assert.equal(r.amount, null);
  assert.equal(r.uncertain, true);
  assert.doesNotMatch(r.reasoning, /Two answers/);
  assert.match(r.reasoning, /SAVE20/, "the operator still gets the explanation");
});

/* ------------------------------------------------------------------ */
/* The check reads the WHOLE reasoning; only the display is clipped    */
/* ------------------------------------------------------------------ */

/** A reasoning of exactly `len` chars that ends on the given conclusion. */
function longReasoning(prefix: string, conclusion: string, len: number): string {
  const filler = "and the policy lists the regional services separately, ";
  let body = prefix;
  while (body.length + conclusion.length < len) body += filler;
  return (body.slice(0, len - conclusion.length) + conclusion).slice(0, len);
}

test("FALSE NEGATIVE: a conclusion past the clip point is still caught", async () => {
  // The live defect. `clip()` cut to 400 and the guard then read the CUT text —
  // but the conclusion is the last clause of the sentence, so clipping removes
  // precisely the thing being checked for. A 408-char reasoning ending "the
  // charge is £13.90" beside `amount: 0` passed as a confident £0.00 and would
  // have been relayed as the customer's delivery charge.
  const reason = longReasoning("Belfast is in Northern Ireland ", "so the charge is £13.90.", 408);
  assert.ok(reason.length > 400, "the case only exists past the clip point");
  reply(JSON.stringify({ amount: 0, label: "Free", reasoning: reason, uncertain: false }));
  const r = await ask();
  assert.equal(r.amount, null, "a figure its own reasoning disowns is refused, however long the sentence");
  assert.equal(r.uncertain, true);
  assert.match(r.reasoning, /13\.90/, "and the operator is told what the reasoning concluded");
});

test("FALSE POSITIVE: a correct answer is not binned because the clip ate its conclusion", async () => {
  // The mirror failure, which the original claim missed. A 420-char reasoning
  // walking past the rate it is NOT using ("the standard rate is £7.49…") before
  // concluding "£13.90", with a CORRECT amount of 13.90, clipped down to only
  // the 7.49 — so the guard fired and a right answer was thrown away with a
  // fabricated "the reasoning concludes 7.49 but the figure given was 13.90".
  const reason = longReasoning("The standard rate is £7.49 for mainland ", "so the charge is £13.90.", 420);
  reply(JSON.stringify({ amount: 13.9, label: "Cornwall", reasoning: reason, uncertain: false }));
  const r = await ask();
  assert.equal(r.amount, 13.9, "the correct suggestion survives");
  assert.equal(r.uncertain, false);
  assert.doesNotMatch(r.reasoning, /Two answers/);
  assert.ok(r.reasoning.length <= 400, "…and is still clipped for display");
});

test("a four-figure charge is read as itself, not as £1", async () => {
  // `1,250.00` matched only the `1` before the thousands separator, so every
  // correct answer above £999 read as "concludes £1" and was binned.
  assert.deepEqual(advise.concludedAmounts("the charge is £1,250.00 for this pallet"), [1250]);
  reply(JSON.stringify({ amount: 1250, label: "Pallet", reasoning: "So the charge is £1,250.00.", uncertain: false }));
  assert.equal((await ask()).amount, 1250);
});

test("a provider failure on the RETRY is reported as a provider failure", async () => {
  // Both retry outcomes used to produce "two of your delivery rules both look
  // like they apply" — so a rate limit or an expired key sent the operator off
  // to rewrite a policy that was never the problem.
  let call = 0;
  aiSummary.__setAiComplete(async () => {
    call += 1;
    if (call === 1) return { text: "I need to consider the destination", model: "t" };
    throw new Error("Failed after 3 attempts. Last error: Free tier requests on this model are rate-limited.");
  });
  const r = await ask();
  assert.equal(call, 2);
  assert.equal(r.amount, null);
  assert.match(r.reasoning, /credit/i, "the real cause");
  assert.doesNotMatch(r.reasoning, /delivery rules/, "not a policy problem");
});

test("the completeness claim is only made when the amounts really are complete", async () => {
  // The prompt asserts "Every amount in your policy is covered above" while
  // policyAmounts caps at 15. Telling the model everything is covered when the
  // 16th was dropped invites it to treat an unchecked threshold as settled.
  const many = Array.from({ length: 20 }, (_, i) => `Service ${i}: £${i + 1}.00`).join("\n");
  await settings.setShippingPolicy(many);
  const seen = await promptFor({ lines: LINES, currency: "GBP" });
  assert.match(seen, /not all of them/, "says the list is partial");
  assert.doesNotMatch(seen, /Every amount in your policy is covered/);

  await settings.setShippingPolicy("Free over £200. Otherwise £7.49.");
  assert.match(await promptFor({ lines: LINES, currency: "GBP" }), /Every amount in your policy is covered/);
});
