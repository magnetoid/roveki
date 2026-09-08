/**
 * Turn a provider failure into something a person can act on.
 *
 * AI errors arrive as whatever the SDK or the gateway happened to say, and we
 * were putting that string straight into Kaisha's chat bubble. What a user
 * actually saw was:
 *
 *   "Failed after 3 attempts. Last error: Free tier requests on this model are
 *    rate-limited. Upgrade to paid credits at https://vercel.com/d?to=%2F%5B..."
 *
 * — an SDK retry wrapper, a provider's billing copy and a percent-encoded URL,
 * inside a conversation. Nothing in it says which account, who can fix it, or
 * that the rest of the app is fine. The one useful fact (the AI account is out
 * of credit) is buried in the middle.
 *
 * Kept deliberately small and pattern-based. We do not control these strings and
 * they will change, so the fallback has to stay sane: an unrecognised error
 * still gets a plain sentence rather than a raw dump.
 */

export type AiFailureKind = "quota" | "auth" | "rate" | "timeout" | "unknown";

export interface AiFailure {
  kind: AiFailureKind;
  /** Shown to whoever hit it. Plain, specific, and honest about who can fix it. */
  message: string;
  /** True when an admin has to do something — no amount of retrying will help. */
  needsAdmin: boolean;
}

/** Everything the provider said, lowercased, including nested causes. */
function textOf(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 5; depth++) {
    if (typeof cur === "string") parts.push(cur);
    else if (cur instanceof Error) parts.push(cur.message);
    else if (typeof cur === "object") {
      const o = cur as { message?: unknown; error?: unknown; responseBody?: unknown };
      if (typeof o.message === "string") parts.push(o.message);
      if (typeof o.responseBody === "string") parts.push(o.responseBody);
    }
    cur = (cur as { cause?: unknown })?.cause;
  }
  return parts.join(" | ").toLowerCase();
}

export function describeAiError(err: unknown): AiFailure {
  const t = textOf(err);

  // Out of credit / free-tier exhausted. The distinguishing feature vs a plain
  // rate limit is that waiting does not help, so it must not read like "try
  // again in a minute" — someone has to top the account up.
  if (
    /free tier|upgrade to paid|paid credits|quota|insufficient[_ ]?(quota|credit|funds)|billing|payment required|top[- ]?up/.test(
      t,
    )
  ) {
    return {
      kind: "quota",
      needsAdmin: true,
      message:
        "The AI account has run out of credit, so this couldn't run. An admin needs to top it up with the AI provider — everything else in the app is unaffected.",
      };
  }

  if (/\b401\b|\b403\b|unauthor|invalid api key|authentication|forbidden/.test(t)) {
    return {
      kind: "auth",
      needsAdmin: true,
      message: "The AI provider rejected our credentials. An admin can check the key in Settings → AI APIs.",
    };
  }

  // A genuine rate limit: waiting DOES help, so say so.
  if (/\b429\b|rate.?limit|too many requests|overloaded/.test(t)) {
    return {
      kind: "rate",
      needsAdmin: false,
      message: "The AI provider is rate-limiting us right now. Give it a minute and try again.",
    };
  }

  if (/timeout|timed out|aborted|econnreset|network|fetch failed/.test(t)) {
    return {
      kind: "timeout",
      needsAdmin: false,
      message: "The AI provider didn't respond in time. Try again.",
    };
  }

  return {
    kind: "unknown",
    needsAdmin: false,
    message: "The AI provider returned an error. Try again — if it keeps happening, an admin can check Settings → AI APIs.",
  };
}
