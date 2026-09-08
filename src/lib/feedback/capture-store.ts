"use client";

/**
 * Tiny external store for the automatic feedback screenshot. The capture is
 * kicked off from the EVENT that opens the modal (beginCapture in the avatar
 * menu's click handler) and the modal reads progress via useSyncExternalStore —
 * the house pattern for async state without setState-in-effect.
 *
 * Capture = client-side DOM rasterization (html2canvas-pro, oklch-capable):
 * automatic, no browser permission prompt, dialog elements excluded.
 */

export interface CaptureState {
  status: "idle" | "capturing" | "done";
  shot: string | null;
}

const IDLE: CaptureState = { status: "idle", shot: null };
let state: CaptureState = IDLE;
const subs = new Set<() => void>();

function emit(next: CaptureState) {
  state = next;
  for (const fn of subs) fn();
}

export function subscribeCapture(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
export const readCapture = (): CaptureState => state;
export const readCaptureServer = (): CaptureState => IDLE;

/** Snapshot the WHOLE page (full scroll height, not just the viewport) as a
 * downscaled JPEG data-URL. */
async function captureScreenshot(): Promise<string | null> {
  try {
    const { default: html2canvas } = await import("html2canvas-pro"); // lazy — only when feedback opens
    const doc = document.documentElement;
    // Full document extent, not the visible window.
    const fullW = Math.max(doc.scrollWidth, doc.clientWidth, window.innerWidth);
    const fullH = Math.max(doc.scrollHeight, doc.clientHeight, window.innerHeight);
    // Keep the longest edge near 1600px; a tall page grows in height, so key the
    // scale off width.
    const scale = Math.min(1, 1600 / Math.max(1, fullW));
    const canvas = await html2canvas(document.body, {
      x: 0,
      y: 0,
      width: fullW,
      height: fullH,
      // windowWidth/Height make html2canvas lay out the full document instead of
      // re-clipping to the current viewport.
      windowWidth: fullW,
      windowHeight: fullH,
      scale,
      logging: false,
      useCORS: true,
      // Skip open dialogs (incl. the feedback modal) and dropdown menus so the
      // capture shows the page being reported, not the report UI itself.
      ignoreElements: (el) => {
        const role = el.getAttribute?.("role");
        return role === "dialog" || role === "menu";
      },
    });
    // Full-page JPEGs are larger, so start a notch lower and step down once more
    // if still over the transport cap (~1.5MB base64; server also caps at 2MB).
    const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
    return dataUrl.length > 1_500_000 ? canvas.toDataURL("image/jpeg", 0.5) : dataUrl;
  } catch {
    return null; // rasterization failed — feedback still works without the image
  }
}

/** Start (or restart) a capture. Safe to call from any click handler. */
export function beginCapture(): void {
  if (typeof window === "undefined") return;
  emit({ status: "capturing", shot: null });
  void captureScreenshot().then((shot) => emit({ status: "done", shot }));
}
