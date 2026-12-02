import { requirePageUser } from "@/lib/session";
import { isStoreOn } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { getShippingPolicy, SHIPPING_POLICY_MAX, isStoreShippingQuotesEnabled } from "@/lib/settings";
import { aiConfigured } from "@/lib/crm/ai-summary";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ShippingPolicyForm } from "@/components/settings/shipping-policy-form";
import { ShippingQuotesToggle } from "@/components/settings/shipping-quotes-toggle";

export const dynamic = "force-dynamic";

/**
 * Settings → Delivery: the shop's delivery rules in the owner's own words.
 *
 * The quote editor uses this to SUGGEST a delivery charge for the order being
 * built. It never applies one — a wrong delivery price becomes a wrong customer
 * charge, so the suggestion is something a person reads and clicks.
 */
export default async function DeliverySettingsPage() {
  // Delivery rules only feed the quote editor's suggested charge, so they go with the store.
  if (!(await isStoreOn())) return <PluginDisabled title="Delivery" name="Online store" />;
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to change delivery settings.
      </div>
    );
  }

  const [policy, aiOn, storeQuotes] = await Promise.all([
    getShippingPolicy(),
    aiConfigured(),
    isStoreShippingQuotesEnabled(),
  ]);

  return (
    <div>
      <PageHeader
        title="Delivery"
        description="Write your delivery rules once, and get a suggested delivery charge on every quote you build."
      />
      <div className="grid max-w-3xl gap-4">
        {!aiOn ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Suggestions are off</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              You can still write your policy here, but working out a charge from it needs an AI provider. Set one up in{" "}
              <strong>Settings → AI</strong> and the suggestion appears on the quote editor.
            </CardContent>
          </Card>
        ) : null}

        {/* Above the written rules on purpose: asking the store is the more
            reliable of the two, so the question "do you want the store asked?"
            comes before "what should we fall back on?". */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Delivery prices from your store</CardTitle>
          </CardHeader>
          <CardContent>
            <ShippingQuotesToggle initial={storeQuotes} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your delivery rules</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Paste the delivery terms you already give customers — thresholds, zones, surcharges, whatever you
              actually use. Plain English is fine; you don&apos;t need to make it tidy.
            </p>
            <ShippingPolicyForm initial={policy} max={SHIPPING_POLICY_MAX} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">How it&apos;s used</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>
              When you build a quote, a <strong>Suggest from your delivery rules</strong> button appears in the
              Delivery section. It reads the products on the quote, works out which of your rules applies, and shows
              you the charge with the reason. Nothing is applied until you click to accept it.
            </p>
            <p>
              <strong>Your store still knows best.</strong> If WooCommerce can price delivery for the customer&apos;s
              actual address, use <em>Get delivery options for this address</em> — that answer comes from your store
              and accounts for zones, weight and free-delivery thresholds exactly as checkout would. These rules are
              for the gaps: quotes built before you have an address, and rate cards your store&apos;s zones don&apos;t
              express.
            </p>
            <p>
              If your rules don&apos;t settle a particular order — say they depend on a postcode you haven&apos;t
              entered yet — you&apos;ll be told what&apos;s missing rather than given a number.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
