/**
 * Client-side image downscaling for branding uploads (logos, favicons, avatars).
 * Drop in a full-resolution image and it's shrunk to a small data-URL in the
 * browser instead of being rejected for size. Used by the white-label form and
 * the project Brand page. Browser-only (uses canvas/FileReader).
 */

export interface ResizeOpts {
  /** Longest edge of the output, in px. */
  maxDim: number;
  /** Square cover-crop (avatars) vs contain within maxDim (logos/favicons). */
  square?: boolean;
  /** Output format. jpeg for photos (small), png to preserve transparency. */
  mime?: "image/jpeg" | "image/png";
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("read failed"));
    r.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("decode failed"));
    img.src = src;
  });
}

/**
 * Downscale ANY uploaded image to a small avatar/logo-sized data URL in the
 * browser — so you can drop in a full-resolution photo and it's shrunk to fit
 * instead of being rejected for size. SVGs pass through untouched (they scale
 * losslessly and are already tiny).
 */
export async function downscaleImage(file: File, opts: ResizeOpts): Promise<string> {
  const raw = await readFileAsDataUrl(file);
  if (file.type === "image/svg+xml") return raw; // vector — no raster resize
  const img = await loadImage(raw);
  const { maxDim, square = false, mime = "image/jpeg" } = opts;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return raw; // no canvas → fall back to the original

  if (square) {
    // Cover-crop the centre square, then scale to maxDim×maxDim.
    const side = Math.min(img.width, img.height);
    const sx = (img.width - side) / 2;
    const sy = (img.height - side) / 2;
    canvas.width = maxDim;
    canvas.height = maxDim;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, maxDim, maxDim);
  } else {
    // Contain within maxDim, keeping aspect ratio (never upscale past source).
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }
  return canvas.toDataURL(mime, mime === "image/jpeg" ? 0.85 : undefined);
}
