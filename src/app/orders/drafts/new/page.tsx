import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { requireSalesCommerceUser } from "@/lib/session";
import { isStoreShippingQuotesEnabled } from "@/lib/settings";
import { DraftEditor } from "../draft-editor";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

export default async function NewOrderDraftPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string }>;
}) {
  if (!(await isPluginEnabled("store"))) return <PluginDisabled title="New order" name="Online store" />;
  await requireSalesCommerceUser();
  const customer = (await searchParams).customer?.trim() || null;
  const storeQuotes = await isStoreShippingQuotesEnabled();
  return (
    <div className="space-y-6">
      <SetBreadcrumb label="New draft" />
      <div>
        <Link href="/orders?status=drafts" className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeftIcon className="size-4" /> All drafts
        </Link>
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-heading">New order draft</h1>
      </div>
      <DraftEditor initial={customer ? { customerKey: customer } : undefined} storeQuotes={storeQuotes} />
    </div>
  );
}
