import type { MetadataRoute } from "next";

/** PWA manifest — makes the CRM installable on desktop and mobile.
 * Served at /manifest.webmanifest (public in proxy.ts — the browser fetches
 * it without a session cookie). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Roveki CRM",
    short_name: "Roveki CRM",
    description: "Customer 360 CRM — customers, conversations, deals and outreach.",
    id: "/",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#0f172a",
    theme_color: "#0f172a",
    orientation: "any",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "My Day", url: "/dashboard", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Conversations", url: "/inbox", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Contacts", url: "/contacts", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
