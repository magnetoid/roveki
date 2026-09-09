import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/auth";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const session = await verifySession(req.headers.get("cookie")?.match(/roveki_session=([^;]+)/)?.[1]);
  if (session) await audit({ userId: session.userId, action: "auth.logout", entity: "user", entityId: session.userId });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
