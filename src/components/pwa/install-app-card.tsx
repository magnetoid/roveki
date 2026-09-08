"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { RiDownloadLine, RiCheckboxCircleLine, RiExternalLinkLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** The (non-standard, Chromium-only) install prompt event. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** True when the app is running as an installed PWA (standalone display mode). */
function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    // iOS Safari exposes this legacy flag instead of a display-mode match.
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
}

/** useSyncExternalStore is the SSR-safe way to read browser-only state without a
 * hydration mismatch or a set-state-in-effect (matches src/hooks/use-mobile.ts). */
function subscribeStandalone(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mql = window.matchMedia("(display-mode: standalone)");
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
const noopSubscribe = () => () => {};

/**
 * "Install app" controls for Settings → Account. Turns the browser's native
 * install prompt into an in-app button (Chromium: Chrome/Edge/Android), reports
 * when it's already installed, and gives iOS the manual Add-to-Home-Screen steps
 * (Safari never fires beforeinstallprompt). Nothing is persisted — install state
 * lives in the browser/OS, not our DB.
 */
export function InstallAppCard() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const installed = useSyncExternalStore(subscribeStandalone, isStandalone, () => false);
  const ios = useSyncExternalStore(noopSubscribe, isIos, () => false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault(); // stash it so we can trigger it from our own button
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferred(null);
      toast.success("App installed.");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (!deferred) return;
    setBusy(true);
    try {
      await deferred.prompt();
      await deferred.userChoice;
      setDeferred(null); // a prompt can only be used once
    } catch {
      toast.error("Couldn't open the install prompt — use your browser menu instead.");
    } finally {
      setBusy(false);
    }
  }

  if (installed) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <RiCheckboxCircleLine className="size-4 text-emerald-500" />
        You&apos;re using the installed app. It opens in its own window and works with notifications and offline pages.
      </p>
    );
  }

  if (deferred) {
    return (
      <div className="space-y-2 text-sm">
        <p className="text-muted-foreground">
          Install the CRM as an app — it opens in its own window, launches from your home screen or dock, and keeps you
          signed in.
        </p>
        <Button size="sm" onClick={install} disabled={busy}>
          <RiDownloadLine className="size-3.5" /> Install app
        </Button>
      </div>
    );
  }

  if (ios) {
    return (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <RiExternalLinkLine className="mt-0.5 size-4 shrink-0" />
        On iPhone/iPad: tap the <span className="font-medium">Share</span> button in Safari, then{" "}
        <span className="font-medium">Add to Home Screen</span> to install the CRM as an app.
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground">
      To install the CRM as an app, open your browser menu and choose{" "}
      <span className="font-medium">Install app</span> (or <span className="font-medium">Add to Home Screen</span>). Your
      browser will offer it here as a one-tap button when it&apos;s ready.
    </p>
  );
}
