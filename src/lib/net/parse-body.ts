import { NextResponse } from "next/server";
import type { z } from "zod";

export type ParseResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

/**
 * Parse + validate a JSON request body against a zod schema. Replaces the
 * ubiquitous `(await req.json().catch(() => ({}))) as {…}` pattern, which is a
 * compile-time lie — it never checks the runtime shape. On malformed JSON or a
 * schema violation, returns a ready-to-return 400 carrying the first issue's
 * message; on success, returns the typed, validated data.
 *
 *   const parsed = await parseBody(req, schema);
 *   if (!parsed.ok) return parsed.response;
 *   const body = parsed.data; // fully typed + validated
 */
export async function parseBody<S extends z.ZodTypeAny>(
  req: Request,
  schema: S,
): Promise<ParseResult<z.infer<S>>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Invalid request body.";
    return { ok: false, response: NextResponse.json({ error: msg }, { status: 400 }) };
  }
  return { ok: true, data: parsed.data };
}
