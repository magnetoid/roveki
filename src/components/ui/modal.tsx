"use client";

import { createContext, useContext, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The single app-wide modal shell. Every dialog renders through this so they all
 * look and behave identically: a full-viewport dimmed backdrop and a centred panel.
 *
 * Why a portal to <body> matters: the page's `<main>` uses `animate-rise`, whose
 * `both` fill-mode leaves a persistent `transform` on the element. A non-`none`
 * transform makes that element the containing block for every `position: fixed`
 * descendant — so a modal rendered inline inside the page would anchor its
 * `fixed inset-0` backdrop/centering to `<main>`'s (max-width, padded, centred)
 * box instead of the viewport. Portalling to <body> escapes all such ancestors,
 * which is what guarantees a truly centred panel and a backdrop that covers the app.
 */
const SIZES = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  "2xl": "max-w-2xl",
  "3xl": "max-w-3xl",
  "4xl": "max-w-4xl",
  "5xl": "max-w-5xl",
} as const;

export type ModalSize = keyof typeof SIZES;

/** Open-modal stack (mount order). Only the TOP-most modal reacts to Escape, so
 * a nested modal (e.g. a Log-call dialog inside the Quick-edit modal) closes on
 * its own without also dismissing the modal beneath it and discarding its edits. */
const modalStack: symbol[] = [];

/**
 * Ref-counted scroll lock: the FIRST open locks and the LAST close unlocks, so a
 * modal hosting another (a ConfirmDialog inside an editor) does not unlock the
 * page under the one still open.
 *
 * It marks <html> and lets a stylesheet rule (globals.css) do the locking; it
 * never reads or writes inline styles. Base UI menus, selects and popovers lock
 * the page with inline styles on <body> and undo them a tick after closing, so
 * a menu item that opens a dialog runs both locks at once. A snapshot of
 * <body>'s style taken then is the menu's "hidden", and restoring it on close
 * froze page scroll until a reload. An attribute has nothing to snapshot.
 */
let scrollLockCount = 0;
export function acquireScrollLock() {
  if (scrollLockCount++ === 0) document.documentElement.setAttribute("data-modal-open", "");
}
export function releaseScrollLock() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) document.documentElement.removeAttribute("data-modal-open");
}

/** Links the panel's aria-labelledby to whatever ModalHeader renders as the
 * title, with zero per-caller wiring. */
const TitleIdContext = createContext<string | undefined>(undefined);

/**
 * The Modal's own `onClose`, so ModalHeader's X can share it.
 *
 * It used to be a separate required prop, with a doc comment asking each caller
 * to "pass the same guarded callback used for the Modal's onClose". Some did and
 * some didn't, which is what a convention gets you: in the quick-edit contact
 * modal and the new-conversation dialog the backdrop and Escape were correctly
 * blocked mid-save, and the X beside the title tore the dialog down anyway,
 * abandoning a request already in flight.
 *
 * Making it default to this closes the gap by making the correct thing the thing
 * you get for free. An explicit prop still wins, for the rare header that closes
 * something other than its own modal.
 */
const CloseContext = createContext<(() => void) | undefined>(undefined);

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  size = "4xl",
  panelClassName,
  closeOnBackdrop = true,
  closeOnEscape = true,
  children,
}: {
  open: boolean;
  /** Called on Escape and backdrop click. Guard it (e.g. while a submit is pending)
   * if the modal must not be dismissed. */
  onClose: () => void;
  size?: ModalSize;
  panelClassName?: string;
  closeOnBackdrop?: boolean;
  /** Set false for long forms where a stray Escape would discard unsaved edits. */
  closeOnEscape?: boolean;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const idRef = useRef<symbol | null>(null);
  if (idRef.current === null) idRef.current = Symbol("modal");
  const titleId = useId();

  // Stack membership + scroll lock — keyed to open/unmount only (stable order),
  // NOT to onClose (often a fresh inline arrow each render).
  useEffect(() => {
    if (!open) return;
    const id = idRef.current!;
    modalStack.push(id);
    acquireScrollLock();
    return () => {
      const i = modalStack.lastIndexOf(id);
      if (i >= 0) modalStack.splice(i, 1);
      releaseScrollLock();
    };
  }, [open]);

  // Escape closes only the top-most modal, reading the latest onClose.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !closeOnEscape) return;
      if (modalStack[modalStack.length - 1] !== idRef.current) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose, closeOnEscape]);

  // Move focus INTO the dialog on open (unless a field autoFocus already did),
  // and RETURN it to the opener on close — otherwise keyboard/AT users are left
  // tabbing through the dimmed page behind, and closing drops focus on <body>.
  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();
    return () => {
      restoreRef.current?.focus?.();
    };
  }, [open]);

  // Keep Tab cycling inside the panel. Attached to the dialog container, so a
  // nested modal (its own portal, later in the DOM) traps independently.
  function onTrapKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusables = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // Portal content lives outside the hydrated root, so rendering it only on the
  // client (guarding on `document`) causes no hydration mismatch. Modals open on
  // user interaction, so `open` is false during SSR anyway.
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={onTrapKeyDown}
    >
      <div
        className="fixed inset-0 bg-overlay animate-fade supports-backdrop-filter:backdrop-blur-[2px]"
        onClick={closeOnBackdrop ? onClose : undefined}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          "relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl bg-card text-card-foreground shadow-[0_20px_48px_-16px_rgb(8_40_41/0.5)] outline-none animate-rise dark:border",
          SIZES[size],
          panelClassName,
        )}
      >
        <TitleIdContext.Provider value={titleId}>
          <CloseContext.Provider value={onClose}>{children}</CloseContext.Provider>
        </TitleIdContext.Provider>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Standard modal header: title (+ optional description) on the left, close
 * button on the right. `children` slots extra actions before the close button.
 *
 * OMIT `onClose` unless the X must close something other than its own modal:
 * the default is the Modal's own handler, so whatever guard that carries (a save
 * in flight, a send in progress) applies to the X for free. Passing one here
 * means repeating the guard by hand, which is how two dialogs ended up letting
 * the X abandon a request the backdrop and Escape were correctly blocking.
 */
export function ModalHeader({
  title,
  description,
  onClose,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Defaults to the enclosing Modal's `onClose`. */
  onClose?: () => void;
  children?: React.ReactNode;
}) {
  const titleId = useContext(TitleIdContext);
  const contextClose = useContext(CloseContext);
  const close = onClose ?? contextClose;
  return (
    <div className="flex items-start justify-between gap-3 px-6.5 pt-6.5 pb-2">
      <div className="min-w-0">
        <div id={titleId} className="text-xl font-semibold tracking-tight text-heading">{title}</div>
        {description ? (
          <p className="mt-1.5 text-sm leading-[1.5] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="-mt-0.5 -mr-1 flex shrink-0 items-center gap-2">
        {children}
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full bg-muted text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={close}
          aria-label="Close"
        >
          <XIcon className="size-4" />
        </Button>
      </div>
    </div>
  );
}

/** Scrollable content region between header and footer. */
export function ModalBody({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto px-6.5 py-4", className)}>{children}</div>;
}

/** Right-aligned action row pinned below the body. */
export function ModalFooter({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("flex items-center justify-end gap-2 px-6.5 pt-2 pb-6.5", className)}>{children}</div>;
}
