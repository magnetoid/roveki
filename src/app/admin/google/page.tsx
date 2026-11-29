import Link from "next/link";
import { RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { getGoogleCalendarConfig, getCredentials, publicAppUrl } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { GoogleAppSettings } from "@/components/admin/google-app-settings";

export const dynamic = "force-dynamic";

type Light = "green" | "amber" | "gray";
const DOT: Record<Light, string> = {
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  gray: "bg-muted-foreground/40",
};

interface Service {
  name: string;
  desc: string;
  light: Light;
  status: string;
  href: string | null;
  hrefLabel: string | null;
}

export default async function AdminGooglePage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        The Google configuration is restricted to admin users.
      </div>
    );
  }

  const [cfg, creds] = await Promise.all([getGoogleCalendarConfig(), getCredentials()]);
  const ga4 = Boolean(creds.googleServiceAccountJson && creds.ga4PropertyId);
  const drive = Boolean(creds.googleServiceAccountJson && creds.googleDriveFolderId);
  const maps = Boolean(creds.googleMapsApiKey);

  const services: Service[] = [
    {
      name: "Calendar & Tasks",
      desc: "Per-user two-way sync — runs on the OAuth app above.",
      light: cfg.verified ? "green" : cfg.configured ? "amber" : "gray",
      status: cfg.verified ? "Verified & working" : cfg.configured ? "Saved, not verified" : "Not set up",
      href: "/settings/calendar",
      hrefLabel: "Connect",
    },
    {
      name: "Google Analytics (GA4)",
      desc: "Website analytics via a Google service account + property ID.",
      light: ga4 ? "green" : "gray",
      status: ga4 ? "Configured" : "Not configured",
      href: "/settings/connectors",
      hrefLabel: "Connectors",
    },
    {
      name: "Drive backups",
      desc: "Encrypted backups to a Drive folder (shares the GA4 service account).",
      light: drive ? "green" : "gray",
      status: drive ? "Configured" : "Not configured",
      href: "/settings/connectors",
      hrefLabel: "Connectors",
    },
    {
      name: "Lead Finder (Google Places)",
      desc: "Prospect search via a Google Maps Platform API key.",
      light: maps ? "green" : "gray",
      status: maps ? "Configured" : "Not configured",
      href: "/settings/connectors",
      hrefLabel: "Connectors",
    },
    {
      name: "Sign in with Google",
      desc: "Staff sign into the platform with Google — existing users only, matched by verified email.",
      light: cfg.verified ? "green" : "gray",
      status: cfg.verified ? "Enabled" : "Verify the OAuth app first",
      href: null,
      hrefLabel: null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google"
        description="Every Google connection for the workspace in one place — the OAuth app (Calendar & Tasks), plus Analytics, Drive backups and Lead Finder. The per-user “Connect Google” button appears only once the OAuth app is verified working."
      />

      <GoogleAppSettings
        clientIdSet={Boolean(cfg.clientId)}
        clientSecretSet={Boolean(cfg.clientSecret)}
        verified={cfg.verified}
        verifiedAt={cfg.verifiedAt}
        redirectUris={[
          `${publicAppUrl()}/api/connectors/gcal/oauth/callback`,
          `${publicAppUrl()}/api/auth/google/callback`,
        ]}
      />

      <section className="max-w-2xl rounded-xl border bg-card p-5">
        <h2 className="mb-1 font-medium">Google services</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Every Google-powered feature and where it&rsquo;s set up. Analytics, Drive and Lead Finder are configured in Settings &rarr; Connectors.
        </p>
        <div className="divide-y divide-border/60">
          {services.map((s) => (
            <div key={s.name} className="flex items-center gap-3 py-2.5">
              <span className={`size-2.5 shrink-0 rounded-full ${DOT[s.light]}`} title={s.status} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{s.name}</div>
                <div className="truncate text-xs text-muted-foreground">{s.desc}</div>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">{s.status}</span>
              {s.href ? (
                <Link
                  href={s.href}
                  className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-primary hover:underline"
                >
                  {s.hrefLabel}
                  <RiArrowRightSLine className="size-3.5" />
                </Link>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
