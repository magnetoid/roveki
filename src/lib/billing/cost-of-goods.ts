/**
 * Whether cost of goods is available at all — the one switch, and nothing else.
 *
 * A file of its own because the settings tab strip is a client component: had
 * this lived in `costs.ts` alongside the importer, importing it there would have
 * pulled `getClient`/`getDb` into the browser bundle. Constants only, no imports,
 * so every consumer — server page, API route, client nav — reads the same value.
 *
 * ## Why it is off (2026-08-09)
 *
 * Not because the importer is broken. It works. Because the figures it unlocks
 * are not trustworthy yet, and a wrong margin is worse than a blank one: a blank
 * margin asks a question, a wrong one gets believed and acted on.
 *
 * Measured against the live store:
 *
 *  - **27.8% of all units shipped (203,916 of 733,120) go out on £0 lines.**
 *    Real goods, real cost, no revenue — the money sits on another line of the
 *    same order.
 *  - **Nine products are ALWAYS free**: Lumi Eyes Needles (20,184 units), Pro
 *    Under Eye Coolers & Consent Forms (14,819), stress balls, lip coolers —
 *    62,759 units against £195 of revenue in total. Give them a cost and they
 *    become near-infinite loss-makers while behaving exactly as intended.
 *  - **All 680 selling products have been given away at least once**, so this is
 *    not a short list of exceptions to special-case.
 *  - Mix-and-match bundles behave the same way: the parent line carries all
 *    £1.19m of bundle revenue while its children ship at £0.
 *
 * ## What has to exist before it goes back on
 *
 * A £0 line modelled as what it is — a cost of sale belonging to the ORDER, not
 * a product sold at a loss. Order-level margin is already computable correctly
 * from that; product-level margin additionally needs an allocation rule, and the
 * natural one is already used elsewhere in this codebase: pro-rate the cost
 * across the order's paid lines by revenue share, exactly as `netLineTotalSql()`
 * pro-rates refunds.
 *
 * Then flip this to `true`. The importer, the CSV parser, the coverage read and
 * any costs already stored are untouched by this switch.
 */
export const COST_OF_GOODS_ENABLED = false;

/** Shown to an admin who goes looking for the feature. */
export const COST_OF_GOODS_DISABLED_REASON =
  "Product costs are turned off until margins can account for free lines. " +
  "Over a quarter of everything the store ships (203,916 units) goes out on £0 lines — " +
  "bundle contents, and nine accessories like needles and under-eye coolers that are never sold " +
  "separately. Those goods cost money but carry no revenue, so loading costs today would report " +
  "heavy losses on products that are performing normally.";
