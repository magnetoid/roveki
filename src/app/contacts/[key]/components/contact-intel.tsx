import type { ComponentProps } from "react";
import { BarList } from "@/components/tremor/bar-list";
import { CategoryBar } from "@/components/tremor/category-bar";
import { Panel } from "@/components/briefing/primitives";
import { formatCurrency, toNumber } from "@/lib/format";
import type { ProfileBrand } from "@/lib/crm/customer-profile";

type BarListData = ComponentProps<typeof BarList>["data"];

/**
 * What they buy, by product and by brand.
 *
 * The "Contact" card that used to lead this block — phone, clinic, address, each
 * with a "No phone" placeholder when absent — is gone: all three now sit in the
 * identity header, where they are read rather than hunted for, and where an
 * empty field costs nothing instead of a line.
 */
export function ContactIntel({
  topProducts,
  topBrands,
  currency,
}: {
  topProducts: BarListData;
  topBrands: ProfileBrand[];
  currency: string;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Top products" caption="By spend, ex-VAT and net of refunds.">
        {topProducts.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">No product lines recorded yet.</p>
        ) : (
          <BarList data={topProducts} valueFormatter={(n) => formatCurrency(n, currency)} />
        )}
      </Panel>
      <Panel title="Brand mix" caption="How their spend splits across brands.">
        {topBrands.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">No brands recorded on these order lines.</p>
        ) : (
          <CategoryBar
            values={topBrands.map((b) => toNumber(b.spent) ?? 0)}
            labels={topBrands.map((b) => b.brand)}
            valueFormatter={(n) => formatCurrency(n, currency)}
          />
        )}
      </Panel>
    </div>
  );
}
