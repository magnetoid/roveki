import { redirect } from "next/navigation";

/** Retired: everything from Connections & Channels — credentials, validation,
 * the Omnisend write switch, webhook URLs, the chat embed snippet and the
 * test-email button — now lives in the Connectors hub (each connector's
 * modal). Campaign stats moved to Settings → Data. */
export default function ConnectionsRetired() {
  redirect("/settings/connectors");
}
