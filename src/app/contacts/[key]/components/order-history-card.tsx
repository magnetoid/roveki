import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { OrderHistory } from "@/components/customers/order-history";
import type { ProfileOrder } from "@/lib/crm/customer-profile";

export function OrderHistoryCard({
  orders,
  currency,
  canOrder = false,
}: {
  orders: ProfileOrder[];
  currency: string;
  canOrder?: boolean;
}) {
  return (
    <Card id="order-history" className="scroll-mt-20 lg:col-span-2">
      <CardHeader>
        <CardTitle className="text-base">
          Order history <span className="text-sm font-normal text-muted-foreground">({orders.length})</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <OrderHistory orders={orders} currency={currency} canOrder={canOrder} />
      </CardContent>
    </Card>
  );
}
