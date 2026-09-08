import { redirect } from "next/navigation";

// Connections moved into Settings → Connectors. Keep this path working for
// existing links/bookmarks.
export default function ConnectionsRedirect() {
  redirect("/settings/connectors");
}
