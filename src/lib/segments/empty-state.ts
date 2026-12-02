/**
 * What the empty Segments page says. With the online store off there are no
 * prebuilt templates to install and no AI generator (both build on order
 * data), so it names only the two buttons the page still has.
 */
export function segmentsEmptyDescription(storeOn: boolean): string {
  return storeOn
    ? "Install the prebuilt RFM, lifecycle, frequency, replenishment and per-product segments, generate one with AI, or build a custom segment or hand-picked list."
    : "Use New segment to build one from your contacts' details, or New list to hand-pick contacts.";
}
