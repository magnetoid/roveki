import { requirePageUser } from "@/lib/session";
import { listAllNotes } from "@/lib/crm/notes";
import { NotesBoard } from "@/components/notes/notes-board";

export const dynamic = "force-dynamic";

export default async function NotesPage() {
  const me = await requirePageUser();

  const initial = await listAllNotes({ userId: me.id, isAdmin: me.role === "admin", role: me.role }, {});
  return <NotesBoard initial={initial} currentUserId={me.id} isAdmin={me.role === "admin"} />;
}
