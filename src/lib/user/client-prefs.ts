/**
 * Client-only mirror of the UI-affecting user preferences (notification sound /
 * toast, chat availability). These are persisted server-side in users.preferences,
 * but the notifications bell and the top-bar avatar need to read them synchronously
 * on every render/poll — so the Quick-settings popup also mirrors them into
 * localStorage and broadcasts a `roveki:prefs` event when they change. Pure client
 * helper; safe to import into "use client" components only.
 */
export interface ClientPrefs {
  notifySound: boolean;
  notifyToast: boolean;
  chatAvailability: string; // online | away
}

const KEY = "roveki_ui_prefs";
export const PREFS_EVENT = "roveki:prefs";

const DEFAULTS: ClientPrefs = { notifySound: false, notifyToast: true, chatAvailability: "online" };

export function readClientPrefs(): ClientPrefs {
  if (typeof window === "undefined") return { ...DEFAULTS };
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw) as Partial<ClientPrefs>;
    return {
      notifySound: typeof p.notifySound === "boolean" ? p.notifySound : DEFAULTS.notifySound,
      notifyToast: typeof p.notifyToast === "boolean" ? p.notifyToast : DEFAULTS.notifyToast,
      chatAvailability: p.chatAvailability === "away" ? "away" : "online",
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Persist to localStorage and notify same-tab listeners (the `storage` event
 * only fires in OTHER tabs, so we dispatch our own event for this one). */
export function writeClientPrefs(prefs: ClientPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* storage full / disabled — the server copy is still the source of truth */
  }
  window.dispatchEvent(new CustomEvent(PREFS_EVENT));
}

/** Subscribe to client-pref changes (this tab via PREFS_EVENT, other tabs via
 * the native storage event). Returns an unsubscribe function. */
export function subscribeClientPrefs(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) fn();
  };
  window.addEventListener(PREFS_EVENT, fn);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(PREFS_EVENT, fn);
    window.removeEventListener("storage", onStorage);
  };
}

// One shared AudioContext for all blips. Creating a fresh context per sound leaks
// them when the autoplay policy leaves the context suspended (onended never fires,
// so it's never closed) — browsers cap live contexts at ~6, after which `new` throws
// and sound dies permanently. A singleton (resumed on demand) avoids that entirely.
let sharedAudioCtx: AudioContext | null = null;

/** Short WebAudio blip for the "new notification" sound — no asset to bundle,
 * respects the browser's autoplay policy (silent until the user has interacted). */
export function playNotifyBlip(): void {
  if (typeof window === "undefined") return;
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
    const ctx = sharedAudioCtx;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.3);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.32);
    // Keep the shared context open — never closed, so nothing accumulates.
  } catch {
    /* audio blocked — silent */
  }
}
