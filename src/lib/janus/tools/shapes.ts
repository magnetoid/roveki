/**
 * Input shapes shared by Janus's tools. They are where two rules live that an
 * independent review of this branch found missing.
 *
 * 1. A CUSTOMER KEY HAS ONE FORM. Janus may type " Ana@Example.com"; the tools
 *    used to accept that and then store it as typed in the activity log and in
 *    proposals — where customer erasure, which matches the canonical key, could
 *    not find it. Normalising in the schema means the stored subject, the title
 *    and the payload are canonical before anything is written.
 *
 * 2. A TAG IS NOT AN ORDINARY WRITE. In this app a tag can opt a customer out
 *    of all contact ("Do not contact"), enrol them in an automation that sends
 *    messages (a `tag_added` trigger), or move them into a segment that is
 *    emailed or pushed to Omnisend. So what Janus may tag without a person is an
 *    ALLOW-list, not a deny-list: only tags in its own namespace, which nothing
 *    else is wired to unless staff deliberately wire it. Every other tag is a
 *    proposal. And consent tags are never Janus's to set or to propose: they
 *    record the customer's own choice.
 */
import { z } from "zod";
import { DO_NOT_CONTACT_TAG } from "@/lib/messaging/consent";

export const customerKey = z.string().trim().toLowerCase().min(3).max(200);

export const JANUS_TAG_PREFIX = "janus:";

/** "Do not contact", and every "Unsubscribed: <channel>" tag, in any casing. */
export function isConsentTag(tag: string): boolean {
  const t = tag.trim().toLowerCase();
  return t === DO_NOT_CONTACT_TAG.toLowerCase() || t.startsWith("unsubscribed:") || t === "unsubscribed";
}

/** A tag Janus may add or remove on its own: `janus:<something>`, exactly. */
export const janusTag = z
  .string()
  .trim()
  .max(60)
  .refine((t) => t.startsWith(JANUS_TAG_PREFIX) && t.length > JANUS_TAG_PREFIX.length, {
    message: `without approval you may only use your own tags, which start with "${JANUS_TAG_PREFIX}" (for example "janus:reviewed"). Any other tag changes what the business does with this customer, so propose it with bulk_add_tag`,
  });

/** A tag Janus may PROPOSE for a person to approve: anything but a consent tag. */
export const proposableTag = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((t) => !isConsentTag(t), {
    message: "consent tags record the customer's own choice; Janus can neither set nor propose them",
  });

/** Message text is plain text. An HTML body would be sent as HTML while the
 * approver is shown its source — link text hiding its target, hidden elements,
 * remote images — so markup is refused before anyone is asked to approve it. */
export const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((t) => !/<\/?[a-z!][^>]*>/i.test(t), { message: "write the message as plain text, with no HTML or markup" });
