import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { requireSalesCommerceUser } from "@/lib/session";
import { isStoreShippingQuotesEnabled } from "@/lib/settings";
import { DraftEditor } from "../draft-editor";

export const dynamic = "force-dynamic";

export default async function NewOrderDraftPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string }>;
}) {
  await requireSalesCommerceUser();
  const customer = (await searchParams).customer?.trim() || null;
  const storeQuotes = await isStoreShippingQuotesEnabled();
  return (
    <div className="space-y-6">
      <SetBreadcrumb label="New draft" />
      <div>
        <Link href="/orders?status=drafts" className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <RiArrowLeftLine className="size-4" /> All drafts
        </Link>
        <h1 className="font-heading text-19 font-semibold tracking-[-0.02em]">New order draft</h1>
      </div>
      <DraftEditor initial={customer ? { customerKey: customer } : undefined} storeQuotes={storeQuotes} />
    </div>
  );
}
