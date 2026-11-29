"use client";

/**
 * One person, drawn the same way everywhere the new-message flow shows them:
 * avatar, who they are, how to reach them.
 *
 * The composition appears three times on this one dialog — the search results,
 * the creatable "message someone new" row, and the staged-recipient bar at the
 * top of step 2 — and it drifted between them: the result rows showed the person
 * while the title bar showed the account, and only one of the three admitted
 * which addresses were actually on file.
 *
 * `company — name` is the title rule, not decoration. A clinic emails from one
 * buyer's address but IS the account, so naming only the person loses which
 * account is being messaged; the avatar takes its initials from whichever of the
 * two is being shown, so the letters match the words.
 */
import { MailIcon, MessageSquareIcon, UserPlusIcon } from "lucide-react";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

export function RecipientRow({
  name,
  company,
  sub,
  badge,
  email,
  phone,
  variant,
  disabled,
  action,
  onClick,
}: {
  name: string;
  /** The account behind the person, when there is one. */
  company?: string | null;
  /** Second line — the address we'd reach them on, or the key we know them by. */
  sub?: string | null;
  /** Appended to the sub-line after a separator, e.g. the lifecycle stage. */
  badge?: string | null;
  /** Rendered as a reachability glyph, not as text — presence is the whole signal. */
  email?: string | null;
  phone?: string | null;
  variant: "result" | "create" | "staged";
  /** `create` only: the row is still shown, but nothing is typed to act on yet. */
  disabled?: boolean;
  /** `staged` only: the right-hand control ("← Change"). */
  action?: React.ReactNode;
  onClick?: () => void;
}) {
  const title = company ? `${company} — ${name}` : name;
  const subLine = [sub, badge].filter(Boolean).join(" · ");
  const staged = variant === "staged";

  const inner = (
    <>
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-full text-xs font-medium",
          staged ? "size-[38px] text-sm" : "size-[34px]",
          variant === "create" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
        )}
      >
        {variant === "create" ? <UserPlusIcon className="size-4" /> : initials(company || name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", staged ? "text-sm font-semibold" : "font-medium")} title={title}>
          {title}
        </span>
        {subLine ? <span className="block truncate text-xs text-muted-foreground">{subLine}</span> : null}
      </span>
      {email || phone ? (
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground/70">
          {email ? <MailIcon className="size-3.5" role="img" aria-label="Email on file"><title>Email on file</title></MailIcon> : null}
          {phone ? <MessageSquareIcon className="size-3.5" role="img" aria-label="Phone on file"><title>Phone on file</title></MessageSquareIcon> : null}
        </span>
      ) : null}
    </>
  );

  // The staged bar is a strip, not a control — its only action is the Change
  // button in the slot, so wrapping the whole thing in a button would put a
  // second, invisible click target under the recipient's name.
  if (staged) {
    return (
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
        {inner}
        {action ? <span className="shrink-0">{action}</span> : null}
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        variant === "create" && "border border-dashed",
        disabled ? "cursor-default opacity-60" : "hover:bg-muted",
      )}
    >
      {inner}
    </button>
  );
}
