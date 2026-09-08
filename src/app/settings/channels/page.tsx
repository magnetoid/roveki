import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Channels were merged into the Connections page. Keep the old URL working. */
export default function ChannelsPage() {
  redirect("/settings/connectors");
}
