import { redirect } from "next/navigation";

/**
 * The About tour was absorbed into the guides.
 *
 * Its content now lives under /help/start, and the two parts that mattered most
 * — the plugin list and the roles grid — are rendered from the live registries
 * instead of being written out. That was not a stylistic choice: the grid here
 * listed FOUR roles when there have been five for some time, so the one role
 * with genuinely surprising behaviour (CRM, which shares the Sales rank but is
 * blind to every store figure) went undocumented. Its safety section had also
 * drifted into being wrong, still claiming the app "can never write back to the
 * shop" after the audited, off-by-default quote-to-order channel shipped.
 *
 * No `dynamic` export, matching the four other redirect stubs in this app.
 */
export default function AboutRedirect() {
  redirect("/help/start/what-is-this-app");
}
