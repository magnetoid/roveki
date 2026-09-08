import type { ComponentProps } from "react";
import { RiBuilding2Line, RiMapPinLine, RiPhoneLine } from "@/lib/icons/remix-shim";
import { BarList } from "@/components/tremor/bar-list";
import { CategoryBar } from "@/components/tremor/category-bar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, toNumber } from "@/lib/format";
import type { ProfileBrand, ProfileContact } from "@/lib/crm/customer-profile";

type BarListData = ComponentProps<typeof BarList>["data"];

export function ContactIntel({
  contact,
  shipContact,
  shipAddressLine,
  addressLine,
  topProducts,
  topBrands,
  currency,
}: {
  contact: ProfileContact | null;
  shipContact: ProfileContact | null;
  shipAddressLine: string;
  addressLine: string;
  topProducts: BarListData;
  topBrands: ProfileBrand[];
  currency: string;
}) {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Contact</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <RiPhoneLine className="size-4 shrink-0 text-muted-foreground" />
            {contact?.phone ? (
              <a href={`tel:${contact.phone}`} className="hover:underline">{contact.phone}</a>
            ) : (
              <span className="text-muted-foreground">No phone</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <RiBuilding2Line className="size-4 shrink-0 text-muted-foreground" />
            <span>{shipContact?.company || contact?.company || <span className="text-muted-foreground">No clinic / company</span>}</span>
          </div>
          <div className="flex items-start gap-2">
            <RiMapPinLine className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>{shipAddressLine || addressLine || <span className="text-muted-foreground">No address</span>}</span>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Top products (by spend)</CardTitle>
        </CardHeader>
        <CardContent>
          <BarList data={topProducts} valueFormatter={(n) => formatCurrency(n, currency)} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Brand mix</CardTitle>
        </CardHeader>
        <CardContent>
          <CategoryBar
            values={topBrands.map((b) => toNumber(b.spent) ?? 0)}
            labels={topBrands.map((b) => b.brand)}
            valueFormatter={(n) => formatCurrency(n, currency)}
          />
        </CardContent>
      </Card>
    </div>
  );
}
