import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { listUsers } from "@/lib/auth/users";

export const dynamic = "force-dynamic";

/** Active teammates for the @-mention autocomplete — any signed-in user may
 * list them (names + emails only; no roles, no hashes). */
export async function GET() {
  try {
    await requireUser();
    const users = await listUsers();
    return NextResponse.json({
      users: users
        .filter((u) => u.active)
        .map((u) => ({ id: u.id, name: u.name, email: u.email })),
    });
  } catch (err) {
    return handleApiError(err, { tag: "[api/users/mentionable] failed:" });
  }
}
