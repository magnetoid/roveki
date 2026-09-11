/**
 * The sentences the email designer says about itself.
 *
 * ADR 0016: a narrated state is one the code computed and the screen reads
 * aloud. The send-readiness note is the only line in the designer that makes a
 * claim about whether an email can actually go out, so it is assembled here
 * from booleans — the way briefing-copy.ts serves the home page — instead of
 * being spelled out in JSX. That keeps it testable without a database and
 * makes it read the same whether or not AI is switched on.
 *
 * Pure module: no imports, no I/O.
 */

export interface SendReadiness {
  /** The tone vocabulary: ok = the Content gate is green, risk = it is not. */
  tone: "ok" | "risk";
  /** Bold coloured opener. */
  lead: string;
  sentence: string;
}

/**
 * What the rail says about whether this campaign can be sent.
 *
 * `bodySaved` mirrors greenFor(draft).content on the email channel, which is
 * exactly `body.trim().length > 0` — the SAVED body, not what is on the canvas.
 * That distinction is the point: an unsaved canvas sends nothing, and a note
 * that turned green the moment a block was dropped would be asserting a state
 * the send path cannot see.
 *
 * Neither sentence claims the design owns the unsubscribe link, because it
 * does not: decorateEmailHtml() appends one at SEND time when the body has no
 * /unsubscribe/ URL, and sets the RFC 8058 headers. There is no authorable
 * token for it — renderTemplate() would resolve an unknown key to "" — so a
 * footer block that promised one would be promising a blank.
 */
export function sendReadiness(bodySaved: boolean): SendReadiness {
  if (!bodySaved) {
    return {
      tone: "risk",
      lead: "Not send-ready:",
      sentence:
        "nothing is saved for this email yet. Build it and press Save — the wizard's Content step stays red until the campaign has a body.",
    };
  }
  return {
    tone: "ok",
    lead: "Send-ready:",
    sentence:
      "the saved email has a body, so the wizard's Content step is green. We add an unsubscribe link at send time if your footer has none.",
  };
}

/* ---------------------------------------------------- the rail's captions --- */

/**
 * ADR 0011: every widget explains itself. These three are the explanations the
 * rail cards carry, kept here (and pinned by tests) because each one is a
 * promise about how the code behaves, not decoration — the first two in
 * particular are the two things people assume wrongly about an email builder.
 */

/** Why a product block does not track the store. */
export const PRODUCT_SNAPSHOT_CAPTION =
  "Product name, price and photo are copied in as they are right now — they do not update if the store changes.";

/** Why changing the brand colour does not repaint the canvas. */
export const BRAND_ACCENT_CAPTION =
  "The accent seeds NEW blocks; blocks already on the canvas keep the colour they were inserted with.";

/** The rail's most common state, which a mockup never shows. */
export const NOTHING_SELECTED_CAPTION = "Nothing selected — click a block on the canvas to edit it.";

/** Why "Products shown" is read-only on a design that has been reopened. */
export const PICKS_FORGOTTEN_HINT =
  "Reopened designs don't remember which products were picked — choose them again to change this.";
