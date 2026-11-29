import { requirePageUser } from "@/lib/session";
import { listAllNotes } from "@/lib/crm/notes";
import { NotesBoard } from "@/components/notes/notes-board";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

export default async function NotesPage() {
  if (!(await isPluginEnabled("notes"))) return <PluginDisabled title="Notes" name="Notes board" />;
  const me = await requirePageUser();

  const initial = await listAllNotes({ userId: me.id, isAdmin: me.role === "admin", role: me.role }, {});
  return <NotesBoard initial={initial} currentUserId={me.id} isAdmin={me.role === "admin"} />;
}
