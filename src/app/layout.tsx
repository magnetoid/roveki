import type { Metadata } from "next";
import {
  Montserrat,
  Inter,
  Poppins,
  Roboto,
  Open_Sans,
  Lato,
  Nunito,
  Work_Sans,
  Manrope,
  DM_Sans,
  Plus_Jakarta_Sans,
  Figtree,
  JetBrains_Mono,
} from "next/font/google";

import "./globals.css";
import { AppShell } from "@/components/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { ErrorReporter } from "@/components/error-reporter";
import { PwaRegister } from "@/components/pwa-register";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { FormatDefaultsProvider } from "@/components/format-defaults-provider";
import { setFormatDefaults } from "@/lib/format";
import { storeCurrency } from "@/lib/analytics/queries";
import { getCurrentUser } from "@/lib/session";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { getTaskBadgeCounts } from "@/lib/crm/task-badge";
import { getUserPreferences } from "@/lib/crm/preferences";
import { isSimulationMode, getMfaPolicy, getRoleAccess, getBranding } from "@/lib/settings";
import { canSeeCommerce, roleCanSee, type NavSection } from "@/lib/roles";
import { enabledPluginIds } from "@/lib/plugins";
import { buildVersion } from "@/lib/changelog";
import { readableTextColor } from "@/lib/color";

/** "v0.1.0 · a1b2c3d" — package version + deployed commit. MUST be the same
 * string /api/version serves: the update notifier compares the two, so any
 * format drift would prompt every open tab to "update" forever. */
const APP_VERSION = buildVersion();

// Figtree is the app typeface (base --font-sans): look C, "Clinic", which the
// owner chose. globals.css sets its font-medium / font-semibold to 600 / 700 under
// [data-font="figtree"], the one-step-heavier emphasis C is drawn with.
const fontSans = Figtree({ variable: "--font-sans", subsets: ["latin"], display: "swap" });
// Inter (look A's face) stays selectable at its own weights (data-font="inter").
const fontInter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap", preload: false });
// Lato was the base until 2026-11; it stays selectable. It ships 400/700 only, so
// globals.css maps medium/semibold to 700 under [data-font="lato"].
const fontLato = Lato({ variable: "--font-lato", subsets: ["latin"], weight: ["400", "700"], display: "swap", preload: false });
// Montserrat stays a selectable option (data-font="montserrat") — no longer the base.
const fontMontserrat = Montserrat({ variable: "--font-montserrat", subsets: ["latin"], display: "swap", preload: false });
// A curated set of Google fonts the user can pick in Settings → Account →
// Appearance. All self-hosted by next/font (no runtime Google request, no layout
// shift); the browser only downloads the one the active [data-font] selects.
const fontPoppins = Poppins({ variable: "--font-poppins", subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", preload: false });
const fontRoboto = Roboto({ variable: "--font-roboto", subsets: ["latin"], weight: ["400", "500", "700"], display: "swap", preload: false });
const fontOpenSans = Open_Sans({ variable: "--font-open-sans", subsets: ["latin"], display: "swap", preload: false });
const fontNunito = Nunito({ variable: "--font-nunito", subsets: ["latin"], display: "swap", preload: false });
const fontWorkSans = Work_Sans({ variable: "--font-work-sans", subsets: ["latin"], display: "swap", preload: false });
const fontManrope = Manrope({ variable: "--font-manrope", subsets: ["latin"], display: "swap", preload: false });
const fontDmSans = DM_Sans({ variable: "--font-dm-sans", subsets: ["latin"], display: "swap", preload: false });
const fontJakarta = Plus_Jakarta_Sans({ variable: "--font-jakarta", subsets: ["latin"], display: "swap", preload: false });
const fontMono = JetBrains_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

/** Every font variable, concatenated onto <html> so any [data-font] can resolve. */
const fontVars = [
  fontSans,
  fontMontserrat,
  fontLato,
  fontPoppins,
  fontRoboto,
  fontOpenSans,
  fontNunito,
  fontWorkSans,
  fontManrope,
  fontDmSans,
  fontJakarta,
  fontInter,
  fontMono,
]
  .map((f) => f.variable)
  .join(" ");

// Title + favicon follow the white-label branding (Super Admin → White-label).
export async function generateMetadata(): Promise<Metadata> {
  const b = await getBranding();
  const name = b.brandName ?? "Roveki CRM";
  return {
    title: name,
    description: `${name} — a Customer 360 CRM: customers, orders, retention, live chat and outreach.`,
    manifest: "/manifest.webmanifest",
    icons: b.brandFavicon
      ? { icon: [{ url: b.brandFavicon }] }
      : {
          icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
          apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
        },
    // "default" (not "black-translucent"): the installed iOS PWA draws its web
    // view BELOW the status bar instead of under it, so the app header can't hide
    // beneath the notch / dynamic island (feedback: "upper top elements
    // overlapping"). Correct in both light and dark themes; black-translucent
    // forced white status-bar text that vanished on the light-mode header.
    appleWebApp: { capable: true, title: name, statusBarStyle: "default" },
  };
}

export const viewport = {
  // Match the OS status bar / address bar to the active theme (Android + desktop).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0f172a" },
  ],
  width: "device-width",
  initialScale: 1,
  // Extend into the safe areas so our own env(safe-area-inset-*) padding (see
  // .app-header-safe / .pt-safe in globals.css) governs the notch, not a letterbox.
  viewportFit: "cover" as const,
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const [user, prefs, enabledPlugins, simulation, mfaPolicy, roleAccess, branding, currency] = await Promise.all([
    getCurrentUser(),
    getProjectPreferences(),
    enabledPluginIds(),
    isSimulationMode(),
    getMfaPolicy(),
    getRoleAccess(),
    getBranding(),
    storeCurrency(),
  ]);
  // App-wide formatting defaults — the store's currency (what the orders are
  // actually in, not the preference's display code), the project timezone and
  // "Show pennies". Set server-side here, since the root layout runs before any
  // page renders, and handed to the client provider below so both sides format
  // identically. Before this, a euro store printed pounds wherever a caller
  // fell back to the module default.
  const formatDefaults = { currency, timeZone: prefs.timezone, showPennies: prefs.moneyDecimals };
  setFormatDefaults(formatDefaults);
  // When the workspace requires 2FA, a signed-in user who hasn't enrolled is
  // shown a blocking enrollment gate (in AppShell) until they set it up.
  const mfaMustEnroll = Boolean(user && mfaPolicy === "required" && !user.mfaEnabled);
  // Which nav sections this user's role may see (Super Admin → Roles overrides).
  const sections: Record<NavSection, boolean> = {
    crm: roleCanSee(user?.role, "crm", roleAccess),
    marketing: roleCanSee(user?.role, "marketing", roleAccess),
    analytics: roleCanSee(user?.role, "analytics", roleAccess),
    system: roleCanSee(user?.role, "system", roleAccess),
  };
  const [taskBadge, userPrefs] = user
    ? await Promise.all([getTaskBadgeCounts(user.id), getUserPreferences(user.id)])
    : [null, null];
  // Density/font/text-size are applied SSR-side (no flash) from the user's saved
  // preference; Settings → Account → Appearance updates them live. Theme is
  // handled by next-themes' script.
  const density = userPrefs?.density === "compact" ? "compact" : "comfortable";
  const fontChoice = userPrefs?.fontChoice ?? "figtree";
  const textSize = userPrefs?.textSize ?? "md";
  return (
    <html
      lang="en"
      suppressHydrationWarning
      data-density={density}
      data-font={fontChoice}
      data-text-size={textSize}
      className={`${fontVars} antialiased`}
    >
      <body className="font-sans">
        {branding.brandColor ? (
          <style
            dangerouslySetInnerHTML={{
              // Override the primary foreground too, or a light brand colour washes
              // out everything on bg-primary (buttons, the user avatar initials). The
              // focus rings follow it, or they stay look C's teal around brand buttons.
              __html: `:root,.dark{--primary:${branding.brandColor};--primary-foreground:${readableTextColor(branding.brandColor)};--ring:${branding.brandColor};--sidebar-primary:${branding.brandColor};--sidebar-primary-foreground:${readableTextColor(branding.brandColor)};--sidebar-ring:${branding.brandColor}}`,
            }}
          />
        ) : null}
        <ThemeProvider>
          <TooltipProvider>
            <AppShell
              user={user ? { name: user.name, email: user.email, role: user.role } : null}
              companyName={prefs.companyName}
              taskBadge={taskBadge}
              enabledPlugins={enabledPlugins}
              sections={sections}
              commerce={canSeeCommerce(user?.role, roleAccess)}
              simulation={simulation}
              mfaMustEnroll={mfaMustEnroll}
              appVersion={APP_VERSION}
              branding={branding}
              uiPrefs={
                userPrefs
                  ? {
                      notifySound: userPrefs.notifySound ?? false,
                      notifyToast: userPrefs.notifyToast ?? true,
                      chatAvailability: userPrefs.chatAvailability ?? "online",
                    }
                  : null
              }
            >
              <FormatDefaultsProvider defaults={formatDefaults}>{children}</FormatDefaultsProvider>
            </AppShell>
          </TooltipProvider>
          <Toaster richColors position="top-right" />
        </ThemeProvider>
        <PwaRegister />
        <ErrorReporter />
        {/* No <Analytics /> or <SpeedInsights />: both inject a script from
            /_vercel/…, which only exists on Vercel's edge. The app deploys to
            Coolify (ADR 0019 / DEPLOY.md), so every page load was making two
            requests that 404'd in every visitor's console. The browser smoke
            run is what found them. Re-add with the host if it ever changes. */}
      </body>
    </html>
  );
}
