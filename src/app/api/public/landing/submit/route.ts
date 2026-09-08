import { NextResponse } from "next/server";
import { z } from "zod";
import { isPluginEnabled } from "@/lib/plugins";
import { getLandingPage } from "@/lib/landing/store";
import { processLandingSubmission } from "@/lib/landing/submit";
import { verifyTurnstile } from "@/lib/auth/turnstile";
import { rateLimit } from "@/lib/redis";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

const Body = z.object({
  pageId: z.number().int().positive(),
  name: z.string().max(200).optional().default(""),
  email: z.string().email().max(320),
  phone: z.string().max(60).optional().default(""),
  company: z.string().max(200).optional().default(""),
  message: z.string().max(4000).optional().default(""),
  consent: z.boolean().optional().default(false),
  website: z.string().optional().default(""), // honeypot
  turnstileToken: z.string().optional().default(""),
  sourceUrl: z.string().max(2000).optional().default(""),
  utm: z.record(z.string(), z.string()).optional().nullable(),
});

function clientIp(req: Request): string | null {
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

/** Public lead-form submit (proxy allow-lists /api/public/). Same-origin only —
 * no CORS headers. Order: validate → honeypot → rate limit → Turnstile → page
 * checks → pipeline. */
export async function POST(req: Request) {
  try {
    if (!(await isPluginEnabled("landing-pages"))) return NextResponse.json({ error: "unavailable" }, { status: 404 });

    // parseBody owns only the JSON read (→ uniform 400 on malformed JSON); the
    // strict `Body` schema stays as the hand-validation so the public error
    // message ("Please check…") is preserved byte-identical on schema failures.
    const raw = await parseBody(req, z.unknown());
    if (!raw.ok) return raw.response;
    const parsed = Body.safeParse(raw.data);
    if (!parsed.success) return NextResponse.json({ error: "Please check the form and try again." }, { status: 400 });
    const b = parsed.data;

    // Honeypot: a bot filled the hidden field → pretend success, record nothing.
    if (b.website.trim()) return NextResponse.json({ ok: true, message: "Thanks!" });

    const ip = clientIp(req);
    // Fails open when Redis isn't configured — honeypot + Turnstile still guard.
    if (ip) {
      const perIp = await rateLimit(`landing:ip:${ip}`, 20, 600);
      if (!perIp.ok) return NextResponse.json({ error: "Too many submissions — please try again shortly." }, { status: 429 });
    }
    const perPage = await rateLimit(`landing:page:${b.pageId}`, 300, 3600);
    if (!perPage.ok) return NextResponse.json({ error: "This form is receiving a lot of traffic — please try again shortly." }, { status: 429 });

    const captcha = await verifyTurnstile(b.turnstileToken, ip);
    if (!captcha.ok) return NextResponse.json({ error: captcha.message ?? "Bot check failed." }, { status: 400 });

    const page = await getLandingPage(b.pageId);
    if (!page || page.status !== "published" || page.form?.enabled === false) {
      return NextResponse.json({ error: "This form isn't accepting submissions." }, { status: 404 });
    }
    if (page.form?.consentRequired && !b.consent) {
      return NextResponse.json({ error: "Please tick the consent box to continue." }, { status: 400 });
    }

    const result = await processLandingSubmission(page, {
      email: b.email,
      name: b.name,
      phone: b.phone,
      company: b.company,
      message: b.message,
      consent: b.consent,
      sourceUrl: b.sourceUrl,
      utm: b.utm ?? null,
      ip,
      userAgent: req.headers.get("user-agent"),
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, {
      tag: "[landing] submit failed:",
      message: "Something went wrong — please try again.",
    });
  }
}
