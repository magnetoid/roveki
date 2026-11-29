import { verifyToken } from "@/lib/messaging/email-tracking";
import { unsubscribeState } from "@/lib/campaigns/engagement";
import { actionUnsubscribeState } from "@/lib/automation/engagement";
import { getBranding } from "@/lib/settings";
import { UnsubscribeConfirm } from "@/components/unsubscribe-confirm";

export const dynamic = "force-dynamic";

/**
 * Public unsubscribe page (linked from every campaign email footer). Shows a
 * confirm button — the actual opt-out happens only on the button's POST to
 * /api/public/e/u/[token], NEVER on this GET (mail scanners prefetch links,
 * and a GET that unsubscribes would opt people out silently).
 */
export default async function UnsubscribePage(props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  // A malformed %-escape makes decodeURIComponent throw — render the invalid-link
  // state instead of a 500 error page.
  let decoded = "";
  try {
    decoded = decodeURIComponent(token);
  } catch {
    decoded = "";
  }
  const parsed = decoded ? verifyToken("u", decoded) : null;
  const state = parsed
    ? parsed.kind === "a"
      ? await actionUnsubscribeState(parsed.id)
      : await unsubscribeState(parsed.id)
    : null;
  const branding = await getBranding();
  const brand = branding.brandName?.trim() || "Roveki CRM";

  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/30 p-6">
      <div className="w-full max-w-md rounded-xl border bg-background p-8 shadow-sm">
        <h1 className="mb-1 text-14p5 font-semibold">{brand}</h1>
        {state ? (
          <UnsubscribeConfirm
            token={decoded}
            maskedEmail={state.maskedEmail}
            alreadyUnsubscribed={state.alreadyUnsubscribed}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            This unsubscribe link isn&apos;t valid — it may have been truncated by your mail app. You can also reply
            to the email and ask to be removed.
          </p>
        )}
      </div>
    </div>
  );
}
