/**
 * Fixtures the smoke run needs that the demo seed does not create.
 *
 * Two kinds of gap, both of which would otherwise make a browser test pass by
 * finding nothing:
 *
 *  - Non-core features ship OFF (ADR 0014). A screen behind a disabled plugin
 *    renders nothing, so a test that opens it reads as coverage it is not
 *    giving. Switched on here, in the throwaway e2e database only — the product
 *    default is untouched.
 *  - The seed fills the store mirror but creates no campaign, so the campaigns
 *    list is empty and the wizard has nothing to open.
 */
import { setPluginEnabled } from "@/lib/settings";
import { createCampaign, listCampaigns } from "@/lib/campaigns/store";

const PLUGINS = ["campaigns"];

async function main() {
  for (const id of PLUGINS) {
    await setPluginEnabled(id, true);
    console.log(`[e2e] plugin on: ${id}`);
  }

  // A DRAFT, deliberately: the builder only opens drafts, and a sent campaign
  // would redirect the wizard away.
  const existing = await listCampaigns().catch(() => []);
  if (existing.length === 0) {
    const id = await createCampaign({ name: "Smoke draft campaign", channel: "email", segmentId: null, body: "" }, 1);
    console.log(`[e2e] draft campaign created: ${id}`);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
