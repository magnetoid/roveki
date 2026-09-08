"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Branding } from "@/lib/settings";

const EMPTY: Branding = { brandName: null, brandLogo: null, brandLogoDark: null, brandTagline: null, brandFavicon: null, brandColor: null, kaishaAvatar: null, aiName: null };

const BrandingContext = createContext<Branding>(EMPTY);

/** Makes the white-label branding available to client components (the sidebar,
 * Kaisha's avatar…) without threading props through the tree. Fed once from the
 * server layout. `import type` keeps settings.ts server code out of the bundle. */
export function BrandingProvider({ value, children }: { value: Branding; children: ReactNode }) {
  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding(): Branding {
  return useContext(BrandingContext);
}
