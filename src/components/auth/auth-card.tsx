/**
 * The auth shell — the one card every unauthenticated screen sits in.
 *
 * /login, /reset-password and /mfa-setup each hand-rolled their own centred
 * card with three different paddings, three different headings and (on two of
 * them) a copy-pasted white-label logo block. This is that shape written once:
 * canvas → card → brand lockup → H1 → sub-copy → body → footer.
 *
 * `Panel` from the Briefing language is deliberately NOT reused here. Panel is
 * a data panel — a title, a finding caption and content sized for a dashboard
 * grid. It carries no brand slot, no full-viewport frame and no footer, and an
 * auth screen has no numbers to find anything in.
 *
 * No "use client", no hooks and no server-only imports on purpose: /login is a
 * client boundary (a three-stage stateful form) while /reset-password renders
 * its shell on the server, and both need the same card. That is also why the
 * display NAME arrives resolved as a string rather than this module reading
 * `getBranding()` / `APP_NAME` — `@/lib/brand` pulls in the database driver,
 * which must never cross into a browser chunk.
 */
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export interface BrandIdentity {
  /** Already-resolved display name — `branding.brandName || APP_NAME`. Never a
   *  literal typed at the call site. */
  name: string;
  /** White-label logo (data-URL or URL); null falls back to the monogram. */
  logo?: string | null;
  /** Dark-theme logo variant; falls back to `logo`. */
  logoDark?: string | null;
}

/**
 * Brand identity: the uploaded white-label logo when there is one, else a
 * monogram square built from the display name's first character — the same
 * rule the sidebar header uses, so a white-labelled workspace looks like
 * itself from the sign-in screen onward.
 */
export function BrandLockup({ name, logo = null, logoDark = null, className }: BrandIdentity & { className?: string }) {
  const initial = name.trim().charAt(0).toUpperCase();
  if (logo) {
    return (
      <div className={cn("flex items-center", className)}>
        {/* Both variants render; CSS picks by theme so there is no swap flash. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo */}
        <img src={logo} alt={name} className="h-8 w-auto dark:hidden" />
        {/* eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo */}
        <img src={logoDark ?? logo} alt={name} className="hidden h-8 w-auto dark:block" />
      </div>
    );
  }
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span
        aria-hidden="true"
        className="flex size-[34px] items-center justify-center rounded-lg bg-foreground text-[14px] font-black text-background"
      >
        {initial}
      </span>
      <span className="text-[16px] font-black tracking-[-0.01em] text-foreground">{name}</span>
    </div>
  );
}

/**
 * The 380px auth card. `brand` is optional: the two-factor enrolment gate is
 * also rendered from inside the app shell, where no branding has been fetched,
 * and showing the product's own name there would be a lie in a white-labelled
 * workspace. No brand → no lockup.
 */
export function AuthCard({
  brand,
  title,
  description,
  children,
  footer,
}: {
  brand?: BrandIdentity | null;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-[380px] rounded-xl border bg-card px-7 py-[30px] shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        {brand ? <BrandLockup {...brand} /> : null}
        <h1 className={cn("text-[18px] font-black tracking-[-0.01em] text-foreground", brand && "mt-5")}>{title}</h1>
        {description ? (
          <p className="mt-[5px] text-[12.5px] leading-[1.55] text-muted-foreground">{description}</p>
        ) : null}
        {children ? <div className="mt-[18px]">{children}</div> : null}
        {footer ? <div className="mt-[14px] text-center text-[12px] text-muted-foreground">{footer}</div> : null}
      </div>
    </div>
  );
}

/** Shared geometry for the auth screens' stacked full-width controls, so the
 *  dark primary CTA and `SignInWithGoogle` (h-10) line up instead of stepping. */
export const AUTH_CONTROL = "h-10 w-full rounded-[7px]";

/** The dark primary action ("Continue", "Verify", "Set new password"). */
export const AUTH_CTA = `${AUTH_CONTROL} bg-foreground text-[13px] font-bold text-background hover:bg-foreground/85`;

/** Field control height, matching the CTA above it. The md: repeat is not
 *  decorative — `Input` carries `md:text-sm`, which would otherwise win back
 *  the size on every desktop viewport. */
export const AUTH_FIELD = "h-10 rounded-[7px] px-3 text-[13px] md:text-[13px]";

/** Field label: 11.5px/700 in the Briefing label colour, 4px above its input. */
export const AUTH_LABEL = "mb-1 text-[11.5px] font-bold text-label";

/** The small centred link that ends a card ("Forgot password?", "Back to sign in"). */
export const AUTH_LINK =
  "text-[12px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline";

/** "or" rule between the password CTA and Google SSO. */
export function AuthDivider({ label = "or" }: { label?: string }) {
  return (
    <div className="my-0.5 flex items-center gap-2.5">
      <span className="h-px flex-1 bg-border" />
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * The error slot the artboard has no room for and every real sign-in needs.
 * Collapses to nothing when there is no error — it does not reserve height —
 * and is announced, because a failure the screen reader never hears is a
 * screen that silently does nothing.
 */
export function AuthError({ children }: { children?: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-[12.5px] leading-[1.5] text-destructive">
      {children}
    </p>
  );
}

/** A labelled field: the label/input pairing every auth card repeats. */
export function AuthField({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div>
      <Label htmlFor={id} className={AUTH_LABEL}>
        {label}
      </Label>
      {children}
    </div>
  );
}
