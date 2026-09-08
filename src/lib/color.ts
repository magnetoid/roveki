/**
 * Small colour helpers for white-label theming. When a brand colour overrides
 * `--primary`, anything using `bg-primary text-primary-foreground` (buttons, the
 * user avatar, sidebar highlight) needs a foreground that actually contrasts the
 * brand colour — otherwise a light brand washes the text/initials out. We pick
 * black or white by the brand colour's perceived luminance.
 */

/** Parse a #rgb or #rrggbb hex string to 0-255 channels, or null if malformed. */
export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.trim().replace(/^#/, "");
  const full = m.length === 3 ? m.replace(/(.)/g, "$1$1") : m;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

/** Relative luminance (WCAG) in 0..1 for an sRGB colour. */
export function luminance({ r, g, b }: { r: number; g: number; b: number }): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * The readable text colour (black or white) to place ON TOP of `bg`. Light
 * backgrounds get black text, dark backgrounds white. Falls back to white for a
 * malformed colour (matches the app's default dark `--primary`).
 */
export function readableTextColor(bg: string): "#000000" | "#ffffff" {
  const rgb = hexToRgb(bg);
  if (!rgb) return "#ffffff";
  // 0.5 threshold on WCAG luminance separates "light" from "dark" reliably for
  // solid brand colours (a #ffcc00 yellow → 0.79 → black; a #2563eb blue → 0.16 → white).
  return luminance(rgb) > 0.5 ? "#000000" : "#ffffff";
}
