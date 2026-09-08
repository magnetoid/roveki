"use client";

import { cn } from "@/lib/utils";
import { useBranding } from "@/components/branding-provider";

/** The bundled default portrait (public/kaisha.jpg, committed with the app). */
const DEFAULT_AVATAR = "/kaisha.jpg";

/**
 * Kaisha's avatar — the image uploaded in Super Admin → White-label (stored in
 * settings, read via the branding context) when set, else the bundled default
 * portrait, so she has a face out of the box and white-labels can replace it.
 * Size/shape via className.
 */
export function KaishaAvatar({ className }: { className?: string }) {
  const { kaishaAvatar } = useBranding();
  return (
    // eslint-disable-next-line @next/next/no-img-element -- data-URL/URL avatar from settings
    <img
      src={kaishaAvatar || DEFAULT_AVATAR}
      alt="Kaisha"
      className={cn("shrink-0 rounded-xl object-cover", className)}
    />
  );
}
