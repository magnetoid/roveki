import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** /settings lands on the Project surface for those who have it; personal settings
 * are reached from the avatar dropdown (My account). */
export default async function SettingsIndex() {
  const me = await requirePageUser();
  if (me.role === "admin") redirect("/settings/project");
  if (atLeastRole(me.role, "manager")) redirect("/settings/import");
  redirect("/settings/account");
}
