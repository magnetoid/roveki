"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { RiArrowDownSLine, RiArrowLeftLine, RiFeedbackLine, RiFlaskLine, RiBookOpenLine, RiLogoutBoxRLine, RiSettings3Line, RiShieldCheckLine, RiSparkling2Line, RiUser3Line } from "@/lib/icons/remix-shim";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { BrandingProvider } from "@/components/branding-provider";
import type { Branding } from "@/lib/settings";
import { AdminSidebar, isAdminRoute } from "@/components/admin-sidebar";
import { Separator } from "@/components/ui/separator";
import { TaskBadge } from "@/components/task-badge";
import { NotificationsBell } from "@/components/notifications-bell";
import { StaffPushNudge } from "@/components/staff-push-nudge";
import { GlobalSearch } from "@/components/global-search";
import { PageHelpButton } from "@/components/page-help-button";
import { PageIntro } from "@/components/page-intro";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { QuickNoteButton } from "@/components/notes/quick-note-button";
import { CallHud } from "@/components/calls/call-hud";
import { FeedbackModal } from "@/components/feedback/feedback-modal";
import { UpdateNotifier } from "@/components/update-notifier";
import { MfaRequiredGate } from "@/components/users/mfa-required-gate";
import { beginCapture } from "@/lib/feedback/capture-store";
import { unsubscribeThisDevice } from "@/lib/push/unsubscribe-device";
import { readClientPrefs, subscribeClientPrefs, writeClientPrefs, type ClientPrefs } from "@/lib/user/client-prefs";
import { atLeastRole, type NavSection } from "@/lib/roles";
import { cn } from "@/lib/utils";

function userInitials(user: { name: string | null; email: string }): string {
  const base = user.name?.trim() || user.email;
  const parts = base.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase();
}

type SessionUser = { name: string | null; email: string; role: string };

/**
 * Self-contained user menu, anchored to the top-right corner. Built with plain
 * React (state + click-outside + <Link> navigation) on purpose — the base-ui
 * Menu wouldn't reliably open or navigate here.
 */
function UserMenu({ user, appVersion }: { user: SessionUser; appVersion?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Presence dot from the client-mirrored prefs — null on the server so the dot
  // only appears after mount (no SSR/CSR mismatch), then tracks live changes.
  const availability = useSyncExternalStore(
    subscribeClientPrefs,
    () => readClientPrefs().chatAvailability,
    () => null as string | null,
  );

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function signOut() {
    // Keep the menu open with a busy state until the logout round-trip settles;
    // a silent failure here would leave the user believing they signed out
    // while the session is still live.
    setSigningOut(true);
    try {
      // Drop this device's push subscription first (audit E11) — it's keyed to the
      // device, not the session, so leaving it would keep pushing this user's
      // notifications to a shared browser after they log out. Best-effort.
      await unsubscribeThisDevice();
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) throw new Error();
      setOpen(false);
      router.replace("/login");
      router.refresh();
    } catch {
      toast.error("Sign out failed — check your connection and try again.");
    } finally {
      setSigningOut(false);
    }
  }

  const item =
    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent";

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="relative flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground ring-1 ring-inset ring-black/10 dark:ring-white/15">
          {userInitials(user)}
          {availability ? (
            <span
              className={cn(
                "absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background",
                availability === "away" ? "bg-amber-500" : "bg-emerald-500",
              )}
              title={availability === "away" ? "Away" : "Online"}
            />
          ) : null}
        </span>
        <span className="hidden leading-tight sm:block">
          <span className="block text-sm font-medium">{user.name || user.email}</span>
          <span className="block text-xs capitalize text-muted-foreground">{user.role}</span>
        </span>
        <RiArrowDownSLine className={`size-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-1 w-56 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          <div className="px-2 py-1.5">
            <div className="truncate text-sm font-medium">{user.name || "Account"}</div>
            <div className="truncate text-xs text-muted-foreground">{user.email}</div>
          </div>
          <div className="my-1 h-px bg-border" />
          {/* "My account" is now the single personal-settings home — appearance
              (theme/font/text size/density), calling number and security all live
              on it, so the old floating "Quick settings" popup was removed. */}
          <Link href="/settings/account" role="menuitem" className={item} onClick={() => setOpen(false)}>
            <RiUser3Line className="size-4" /> My account
          </Link>
          {atLeastRole(user.role, "manager") ? (
            <Link href="/settings" role="menuitem" className={item} onClick={() => setOpen(false)}>
              <RiSettings3Line className="size-4" /> Project settings
            </Link>
          ) : null}
          {user.role === "admin" ? (
            <Link href="/admin" role="menuitem" className={item} onClick={() => setOpen(false)}>
              <RiShieldCheckLine className="size-4" /> Super Admin
            </Link>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              beginCapture(); // snapshot the screen NOW, before the modal covers it
              setFeedbackOpen(true);
            }}
            className={item}
          >
            <RiFeedbackLine className="size-4" /> Send feedback
          </button>
          <Link href="/version" role="menuitem" className={item} onClick={() => setOpen(false)}>
            <RiSparkling2Line className="size-4" /> What&apos;s new
          </Link>
          <Link href="/help" role="menuitem" className={item} onClick={() => setOpen(false)}>
            <RiBookOpenLine className="size-4" /> Help &amp; guides
          </Link>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            onClick={signOut}
            disabled={signingOut}
            className={`${item} text-destructive hover:bg-destructive/10 disabled:opacity-60`}
          >
            <RiLogoutBoxRLine className="size-4" /> {signingOut ? "Signing out…" : "Sign out"}
          </button>
          {appVersion ? (
            <Link
              href="/version"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="block px-2 pb-1 pt-1.5 text-10 tabular-nums text-muted-foreground/70 hover:text-foreground hover:underline"
              title="App version · deployed commit — view what's new"
            >
              {appVersion}
            </Link>
          ) : null}
        </div>
      ) : null}
      {/* key remounts per open so per-report state (text, removed-shot) resets. */}
      {feedbackOpen ? <FeedbackModal key="fb" open onClose={() => setFeedbackOpen(false)} appVersion={appVersion} /> : null}
    </div>
  );
}

/**
 * App chrome (sidebar + header). Rendered for every route except the standalone
 * /login screen. Shows the signed-in user menu in the top-right.
 */
export function AppShell({
  children,
  user,
  companyName,
  taskBadge,
  enabledPlugins,
  sections,
  commerce,
  uiPrefs,
  simulation,
  mfaMustEnroll,
  appVersion,
  branding,
}: {
  children: React.ReactNode;
  user: SessionUser | null;
  companyName?: string;
  taskBadge?: { overdue: number; today: number } | null;
  enabledPlugins?: string[];
  /** Per-role nav-section visibility (Super Admin → Roles); forwarded to the sidebar. */
  sections?: Partial<Record<NavSection, boolean>>;
  /** Whether this role may see commerce data (canSeeCommerce) — hides the nav
   * items flagged `commerce` (AI Insights) from commerce-blind roles. */
  commerce?: boolean;
  /** Global simulation/developer mode — shows a header banner; sends are blocked. */
  simulation?: boolean;
  /** Workspace requires 2FA and this signed-in user hasn't enrolled — block the
   * app behind a forced enrollment screen until they do. */
  mfaMustEnroll?: boolean;
  /** "v0.1.0 · sha" build string shown at the bottom of the avatar menu. */
  appVersion?: string;
  /** White-label branding — provided to client components (sidebar, header) via context. */
  branding: Branding;
  /** Server-authoritative UI prefs (sound/toast/availability) to seed the
   * localStorage mirror the bell + avatar read — so they're correct on first load,
   * not only after the user toggles something in Quick settings. */
  uiPrefs?: ClientPrefs | null;
}) {
  const pathname = usePathname();

  // Seed the client-pref mirror from the server once per load (the server is the
  // source of truth; the popup keeps both in sync thereafter).
  useEffect(() => {
    if (uiPrefs) writeClientPrefs(uiPrefs);
  }, [uiPrefs]);

  if (pathname === "/login") return <>{children}</>;

  // Public pages reachable without a session (proxy allow-list) — they bring
  // their own minimal layout; the app chrome would just flash an empty shell.
  if (pathname.startsWith("/unsubscribe") || pathname.startsWith("/p/")) return <>{children}</>;

  // Workspace requires 2FA but this user hasn't set it up — nothing else is
  // reachable until they enrol (setup happens via /api/account/mfa/*, so the
  // gate works standalone).
  if (mfaMustEnroll) return <MfaRequiredGate />;

  // Full-screen drag-and-drop email/landing designers render fully chrome-free
  // like /login (their own top bar + canvas); page-level guards still apply.
  // Templates reuse the same designer at /settings/templates/[id]/design, and
  // automation email steps at /automation/[id]/design/[nodeId].
  if (
    /^\/(campaigns|landing-pages)\/[^/]+\/design$/.test(pathname) ||
    /^\/settings\/templates\/[^/]+\/design$/.test(pathname) ||
    /^\/automation\/[^/]+\/design\/[^/]+$/.test(pathname)
  )
    return <>{children}</>;

  // Admins on an admin route get the Super Admin chrome (its own sidebar + back link).
  const adminChrome = user?.role === "admin" && isAdminRoute(pathname);
  // The automation / campaign / landing builders (/{…}/{id}/build) keep the app
  // top bar but hide the sidebar and run edge-to-edge at full viewport height
  // (owner preference — full-screen, but still docked to the app's top bar).
  const builderChrome = /^\/(automation|campaigns|landing-pages)\/[^/]+\/build$/.test(pathname);
  // The guides read as documentation, not as a screen of the app: no sidebar, and
  // a top bar carrying only the way back and the avatar menu. Everything else up
  // there (search, quick note, the bell, the "?" button) is for working, and on a
  // page you're reading it's just noise competing with the prose.
  //
  // Navigation doesn't suffer, because the guides carry their own: the home page
  // is a section index, articles have breadcrumbs, prev/next and related links.
  // The back link is the one thing the sidebar was providing that they don't —
  // without it this would be a room with no door.
  const docsChrome = pathname === "/help" || pathname.startsWith("/help/");
  // Communications is a full-height app surface: drop the centered max-width frame
  // and the generous page padding so the mail pane runs edge-to-edge.
  const fullBleed = pathname === "/inbox";

  return (
    <BrandingProvider value={branding}>
    <SidebarProvider>
      <UpdateNotifier current={appVersion} />
      {user && enabledPlugins?.includes("calls") ? <CallHud /> : null}
      {adminChrome ? (
        <AdminSidebar />
      ) : builderChrome || docsChrome ? null : (
        <AppSidebar
          role={user?.role}
          companyName={companyName}
          enabledPlugins={enabledPlugins}
          sections={sections}
          commerce={commerce}
        />
      )}
      <SidebarInset className="pb-safe pr-safe">
        <header className="app-header-safe sticky top-0 z-30 flex shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur-sm supports-[backdrop-filter]:bg-background/60 md:px-6 print:hidden">
          {builderChrome || docsChrome ? null : (
            <>
              <SidebarTrigger className="-ml-1" />
              <Separator orientation="vertical" className="mr-1 h-5" />
            </>
          )}
          {docsChrome ? (
            <>
              <Link
                href="/"
                className="-ml-1 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <RiArrowLeftLine className="size-4" />
                <span className="hidden sm:inline">Back to app</span>
              </Link>
              <Separator orientation="vertical" className="mr-1 h-5" />
            </>
          ) : null}
          {/* Full-screen builders keep the breadcrumb too: the trail (e.g.
              "Campaigns / Summer sale / Build") IS their back-link + title — the
              builder publishes its live name via SetBreadcrumb's path prop. */}
          <Breadcrumbs />
          {!adminChrome && !docsChrome && taskBadge ? <TaskBadge counts={taskBadge} /> : null}
          {simulation ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-amber-400/60 bg-amber-100 px-2 py-0.5 text-11 font-medium text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
              title="Simulation mode is on — all outbound sends are blocked and simulated"
            >
              <RiFlaskLine className="size-3" /> Simulation
            </span>
          ) : null}
          {/* Quick-note + page-help hide below sm: on a phone the title is the
              priority; both remain reachable (notes page / desktop). */}
          {user && !adminChrome && !docsChrome ? (
            <span className="hidden sm:inline-flex">
              <PageHelpButton key={pathname} path={pathname} />
            </span>
          ) : null}
          {user ? (
            <div className="ml-auto flex items-center gap-1.5">
              {!adminChrome && !docsChrome ? <GlobalSearch enabledPlugins={enabledPlugins ?? []} /> : null}
              {/* A standalone note has nowhere to live but the Notes board, so the
                  header button goes when that plugin is off. Notes on a contact,
                  deal or company are core and keep their own buttons. */}
              {!adminChrome && !docsChrome && enabledPlugins?.includes("notes") ? (
                <span className="hidden sm:inline-flex">
                  <QuickNoteButton variant="ghost" size="icon-sm" iconOnly label="Add a note" />
                </span>
              ) : null}
              {!docsChrome ? <NotificationsBell /> : null}
              <UserMenu user={user} appVersion={appVersion} />
            </div>
          ) : null}
        </header>
        {user && !adminChrome && !builderChrome && !docsChrome ? <StaffPushNudge /> : null}
        <main
          key={pathname}
          data-page-content
          className={
            builderChrome
              ? "flex min-h-0 flex-1 flex-col"
              : fullBleed
                ? "flex-1 animate-rise"
                : "mx-auto w-full max-w-[1600px] flex-1 animate-rise p-4 sm:p-5 md:p-6 lg:p-8"
          }
        >
          {/* Every signed-in screen gets an h1. The ones with their own chrome
              (admin, the builders, the full-bleed inbox) get it visually hidden
              rather than not at all — see PageIntro. */}
          {user ? <PageIntro headingOnly={adminChrome || fullBleed || builderChrome} /> : null}
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
    </BrandingProvider>
  );
}
