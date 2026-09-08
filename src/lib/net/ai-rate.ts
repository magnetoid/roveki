import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/redis";

/** Per-user limiter for AI-backed routes. Every call here is a paid model
 * invocation, so a stuck client retry-loop (or a curious user with a script)
 * must not be able to burn gateway tokens freely — none of these routes had
 * any ceiling. Returns the 429 to send, or null to proceed. */
export async function aiRateLimit(
  userId: number,
  bucket: string,
  limit = 30,
): Promise<NextResponse | null> {
  const rl = await rateLimit(`ai:${bucket}:${userId}`, limit, 300);
  if (rl.ok) return null;
  return NextResponse.json(
    { error: "Too many AI requests — give it a few minutes and try again." },
    { status: 429 },
  );
}
