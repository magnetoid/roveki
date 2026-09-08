import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ProductIntelligencePanel } from "@/components/customers/product-intelligence-panel";
import type { CrossSellItem, ProfileProduct } from "@/lib/crm/customer-profile";

export function ProductIntelligenceCard({
  products,
  crossSell,
  currency,
}: {
  products: ProfileProduct[];
  crossSell: CrossSellItem[];
  currency: string;
}) {
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Product intelligence</CardTitle>
        <CardDescription>
          Where to focus the next conversation — lines they&apos;ve stopped buying, products they tried once,
          and cross-sell picks (what similar buyers add, ranked by lift) they haven&apos;t bought yet.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ProductIntelligencePanel products={products} crossSell={crossSell} currency={currency} />
      </CardContent>
    </Card>
  );
}
