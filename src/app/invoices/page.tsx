import { redirect } from "next/navigation";

// The standalone Invoices section was folded into Deals — every invoice is now
// raised from a deal. Keep the URL working by sending it to the Deals list.
export default function InvoicesIndex() {
  redirect("/deals");
}
