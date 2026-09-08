import { notFound, redirect } from "next/navigation";
import { resolveCustomerAlias, listMergedIdentities } from "@/lib/crm/merge";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { getOmnisendStatus } from "@/lib/omnisend/enrich";
import { getCustomerProfile } from "@/lib/crm/customer-profile";
import { getCustomCustomerTypes } from "@/lib/crm/project-preferences";
import { londonToday, londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { resolveShippingAddress, formatAddressLine } from "@/lib/crm/shipping-address";
import { listNotes, listTasks, listMessages } from "@/lib/crm/activity";
import { listTags } from "@/lib/crm/tags";
import { getSavedSummary, aiConfigured } from "@/lib/crm/ai-summary";
import { storeCurrency } from "@/lib/analytics/queries";
import { listUsers } from "@/lib/auth/users";
import { requirePageUser } from "@/lib/session";
import { ROLE_SETS, atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { mailboxViewer } from "@/lib/email/accounts";
import { audit } from "@/lib/audit";
import { clinicPricing } from "@/lib/analytics/pricing";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { BackLink } from "@/components/back-link";
import { TagsPanel } from "@/components/customers/tags-panel";
import { AiSummaryCard } from "@/components/customers/ai-summary-card";
import { PriorityRail } from "@/components/customers/priority-rail";
import { buildActionHistory, actorsOf, listPushSends } from "@/lib/crm/action-history";
import { listDealsForCustomer } from "@/lib/crm/deals";
import { storeEventsForCustomer } from "@/lib/woo/store-events";
import { computeOpportunities } from "@/lib/crm/opportunities";
import { ProfileAttributes } from "@/components/customers/profile-attributes";
import { QuickEditContact } from "@/components/customers/quick-edit-contact";
import { customerEvents } from "@/lib/crm/tracking";
import { QuickActions } from "@/components/customers/quick-actions";
import { SendMessagePanel } from "@/components/customers/send-message-panel";
import { isEmailConfigured } from "@/lib/messaging";
import { credentialsStatus } from "@/lib/settings";
import { renderTemplate, DEFAULT_TEMPLATES } from "@/lib/messaging/templates";
import { reorderUrl } from "@/lib/crm/store-links";
import { listDocuments, blobConfigured } from "@/lib/compliance/documents";
import { listSamples } from "@/lib/crm/samples";
import { listTraining } from "@/lib/growth/training";
import { listSegments, listCustomerSegments } from "@/lib/segments/service";
import { listComplaints, recentComplaintCount } from "@/lib/crm/complaints";
import { contactDisplayName, toNumber } from "@/lib/format";
import { engagementBand, hasEngagementSignal } from "@/lib/crm/engagement";
import { IdentityHeader } from "./components/identity-header";
import { ContactMeta } from "./components/contact-meta";
import { StatusBadges } from "./components/status-badges";
import { MemberSegments } from "./components/member-segments";
import { OpportunitiesCard } from "./components/opportunities-card";
import { KpiHealth } from "./components/kpi-health";
import { Predictions } from "./components/predictions";
import { ProfitabilityCards } from "./components/profitability-cards";
import { ComplaintsCard } from "./components/complaints-card";
import { ReorderOverdueAlert } from "./components/reorder-overdue-alert";
import { OrderHistoryCard } from "./components/order-history-card";
import { ContactIntel } from "./components/contact-intel";
import { ReorderCadence } from "./components/reorder-cadence";
import { ProductIntelligenceCard } from "./components/product-intelligence-card";
import { PricingCard } from "./components/pricing-card";
import { WebsiteActivitySection } from "./components/website-activity-section";
import { OmnisendSection } from "./components/omnisend-section";
import { ClinicCard } from "./components/clinic-card";
import { MergedIdentitiesBanner } from "./components/merged-identities-banner";
import { PossibleDuplicatesBanner } from "./components/possible-duplicates-banner";
import { NotesTasks } from "./components/notes-tasks";
import { DealsCard } from "./components/deals-card";
import { SamplesTraining } from "./components/samples-training";
import { DocumentsSection } from "./components/documents-section";
import { ActivityHistoryCard } from "./components/activity-history-card";
import { StoreActivityCard } from "./components/store-activity-card";
import { FooterBreadcrumbs } from "./components/footer-breadcrumbs";

export const dynamic = "force-dynamic";

export default async function CustomerProfilePage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const customerKey = decodeURIComponent((await params).key);
  // Merged-away identity → land on the surviving contact (its banner explains).
  const aliasTarget = await resolveCustomerAlias(customerKey);
  if (aliasTarget) redirect(`/contacts/${encodeURIComponent(aliasTarget)}`);
  // Load the viewer first: it gates the page (deactivated cookie → redirect, §19)
  // and scopes private-mailbox email in the timeline (listMessages).
  const currentUser = await requirePageUser();
  const viewer = mailboxViewer(currentUser);
  // Deals & pipeline is a plugin — with it off, skip the fetch and hide the panel.
  //
  // The plugin flag says the FEATURE exists, not that this caller may see it.
  // `support` (rank 1) is refused by /deals, /pipeline and /api/deals, and ⌘K
  // deliberately withholds deal titles and values from them (api/search/route.ts
  // names this exact omission as a bug it fixed) — but this page gated on the
  // flag alone, so walking the contact list turned the 360 into an unrestricted
  // pipeline reader for the one role barred from the pipeline everywhere else.
  // Same expression as ⌘K, on purpose.
  const dealsOn = (await isPluginEnabled("deals")) && atLeastRole(currentUser.role, "sales");
  const [profile, currency, allUsers, notes, tasks, tags, aiSummary, deals, creds, docs, aiOn, messages, omnisend, events, segments, pushSends, samples, training, memberSegments, complaints, recentComplaints, mergedIdentities, customTypes, storeActivity, pricing] = await Promise.all([
    getCustomerProfile(customerKey),
    storeCurrency(),
    listUsers(),
    listNotes(customerKey, { userId: currentUser.id, isAdmin: currentUser.role === "admin" }),
    listTasks(customerKey),
    listTags(customerKey),
    getSavedSummary(customerKey),
    dealsOn ? listDealsForCustomer(customerKey) : Promise.resolve([]),
    credentialsStatus(),
    listDocuments(customerKey),
    aiConfigured(),
    listMessages(customerKey, viewer),
    getOmnisendStatus(customerKey),
    customerEvents(customerKey, 25),
    listSegments(),
    listPushSends(customerKey),
    listSamples(customerKey),
    listTraining(customerKey),
    listCustomerSegments(customerKey),
    listComplaints(customerKey),
    recentComplaintCount(customerKey),
    listMergedIdentities(customerKey),
    getCustomCustomerTypes(),
    storeEventsForCustomer(customerKey, 25),
    clinicPricing(customerKey, { limit: 12 }),
  ]);

  if (!profile) notFound();
  const emailConfigured = await isEmailConfigured();
  const currentUserId = currentUser?.id ?? 0;
  const isAdmin = currentUser?.role === "admin";
  // §19 — record who viewed this customer record (append-only; never throws).
  await audit({ userId: currentUser?.id ?? null, action: "customer.view", entity: "customer", entityId: customerKey });
  const opportunities = computeOpportunities(profile, tags, recentComplaints);
  const { summary: s, contact, orders, products, brands, health, profitability, productMargins, crossSell, clinicMates, possibleDuplicates } = profile;

  const issues = orders.filter(
    (o) =>
      o.status === "refunded" ||
      o.status === "cancelled" ||
      o.status === "failed" ||
      Number(o.refundedTotal) > 0,
  );

  const addressLine = [
    contact?.address1,
    contact?.address2,
    [contact?.city, contact?.postcode].filter(Boolean).join(" "),
    contact?.state,
    contact?.country,
  ]
    .filter(Boolean)
    .join(", ");

  const shipContact = resolveShippingAddress(orders[0]?.shipping ?? null, contact);
  const shipAddressLine = formatAddressLine(shipContact);

  const users = allUsers
    .filter((u) => u.active)
    .map((u) => ({ id: u.id, name: u.name, email: u.email }));
  const canAssign = !!currentUser && (currentUser.role === "admin" || currentUser.role === "sales");
  // Ordering is a different permission from editing the contact. This page has no
  // commerce gate of its own (a crm or support seat can open it), so the order
  // actions must match what the order APIs actually allow — otherwise the button
  // is there and the request 403s.
  const canOrder = !!currentUser && (ROLE_SETS.commerceSalesUp as readonly string[]).includes(currentUser.role);
  const segmentIdByName = new Map(segments.map((segment) => [segment.name, segment.id] as const));
  const segmentIdBySlug = new Map(segments.map((segment) => [segment.slug, segment.id] as const));
  const lifecycleSegmentId = s.lifecycleStage ? segmentIdByName.get(s.lifecycleStage) ?? null : null;
  const rfmSegmentId = s.rfmSegment ? segmentIdByName.get(s.rfmSegment) ?? null : null;
  const reorderSegmentId =
    s.reorderStatus === "overdue"
      ? segmentIdBySlug.get("replenish-overdue") ?? null
      : s.reorderStatus === "due_soon" || s.reorderStatus === "coming_up"
        ? segmentIdBySlug.get("replenish-due-soon") ?? null
        : null;
  const wooHref = creds.wooStoreUrl
    ? s.wooCustomerId
      ? `${creds.wooStoreUrl}/wp-admin/user-edit.php?user_id=${s.wooCustomerId}`
      : `${creds.wooStoreUrl}/wp-admin/admin.php?page=wc-orders&s=${encodeURIComponent(customerKey)}`
    : null;

  const topProducts = products.slice(0, 10).map((p) => ({
    name: p.productName ?? `#${p.productId}`,
    value: toNumber(p.totalSpent) ?? 0,
    sub: p.brand ?? undefined,
  }));
  const topBrands = brands.slice(0, 10);
  const cadence = products
    .filter((p) => (p.intervalsCount ?? 0) >= 2)
    .sort((a, b) => (a.dueStatus === "overdue" ? -1 : 0) - (b.dueStatus === "overdue" ? -1 : 0))
    .slice(0, 10);

  const isOverdue = s.reorderStatus === "overdue" || cadence.some((p) => p.dueStatus === "overdue");

  const storeBaseUrl = creds.wooStoreUrl ?? null;
  const topProduct = products[0]
    ? { id: products[0].productId, slug: null as string | null, name: products[0].productName }
    : null;
  const reorderTpl = DEFAULT_TEMPLATES.find((t) => t.key === "reorder")?.body ?? "";
  const firstNameForMsg = contactDisplayName(s, s.customerKey).split(" ")[0] || contactDisplayName(s, s.customerKey);
  const cadenceSuggestions = new Map(
    cadence.map((p) => {
      const text = renderTemplate(reorderTpl, {
        name: firstNameForMsg,
        clinic: contact?.company ?? "your clinic",
        product: p.productName ?? `#${p.productId}`,
      });
      const link = reorderUrl(storeBaseUrl, { slug: null, id: p.productId });
      return [p.productId, { text, link }] as const;
    }),
  );

  const engInput = {
    status: profile.engagement.status,
    omnisendUpdatedAt: profile.engagement.omnisendUpdatedAt,
    lastTrackingAt: profile.engagement.lastTrackingAt,
  };
  // Only show an engagement band when we actually have a signal — otherwise the
  // badge would imply "Not engaging" for an account we've simply never synced.
  const band = hasEngagementSignal(engInput) ? engagementBand(engInput) : null;

  // Unified action history (Rec 2) — merge every source into one filterable stream.
  const actionEvents = buildActionHistory({ orders, notes, tasks, messages, deals, webEvents: events, pushSends, complaints, currency });
  const actionActors = actorsOf(actionEvents);

  // Priority rail (Rec 1) — the "what to do now" summary, computed once on the
  // server. Day boundaries are Europe/London (the store clock), not server-local
  // UTC, so "overdue"/"today" match what the user sees (audit #25).
  const today = londonToday();
  const startOfDay = londonDayStart(today)?.getTime() ?? 0;
  const endOfDay = londonDayAfter(today)?.getTime() ?? startOfDay + 86_400_000;
  const openTasks = tasks.filter((t) => t.status === "open");
  const overdueTaskCount = openTasks.filter((t) => t.dueAt && new Date(t.dueAt).getTime() < startOfDay).length;
  const todayTaskCount = openTasks.filter((t) => {
    if (!t.dueAt) return false;
    const due = new Date(t.dueAt).getTime();
    return due >= startOfDay && due < endOfDay;
  }).length;
  const nextOpenTask = openTasks[0] ?? null;
  const channelLabelOf = (c: string) =>
    (({ sms: "SMS", whatsapp: "WhatsApp", email: "Email", telegram: "Telegram", chat: "Live chat" }) as Record<string, string>)[c] ?? c;
  const contactCandidates: { label: string; ts: number; iso: string }[] = [];
  const lastInbound = messages.find((m) => m.direction === "in" && m.createdAt);
  if (lastInbound?.createdAt) {
    const dt = new Date(lastInbound.createdAt);
    contactCandidates.push({ label: `${channelLabelOf(lastInbound.channel)} received`, ts: dt.getTime(), iso: dt.toISOString() });
  }
  const lastWebEvent = events.find((e) => e.createdAt);
  if (lastWebEvent?.createdAt) {
    const dt = new Date(lastWebEvent.createdAt);
    contactCandidates.push({ label: lastWebEvent.type === "pageview" ? "Visited site" : lastWebEvent.type.replace(/_/g, " "), ts: dt.getTime(), iso: dt.toISOString() });
  }
  contactCandidates.sort((a, b) => b.ts - a.ts);
  const railData = {
    nextAction: aiSummary?.nextAction ?? null,
    overdueTasks: overdueTaskCount,
    todayTasks: todayTaskCount,
    openTasks: openTasks.length,
    nextTask: nextOpenTask ? { title: nextOpenTask.title, dueAt: nextOpenTask.dueAt ? new Date(nextOpenTask.dueAt).toISOString() : null } : null,
    reorderStatus: s.reorderStatus,
    reorderDays: s.predictedNextOrderAt ? Math.round((new Date(s.predictedNextOrderAt).getTime() - startOfDay) / 86_400_000) : null,
    healthStatus: health.status,
    isVip: health.status === "VIP",
    lastContact: contactCandidates[0] ? { label: contactCandidates[0].label, ts: contactCandidates[0].iso } : null,
    customerKey: s.customerKey,
  };

  return (
    <div>
      <SetBreadcrumb label={contactDisplayName(s, s.customerKey)} />
      <BackLink
        fallbackHref="/contacts"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <RiArrowLeftLine className="size-4" /> Customers
      </BackLink>

      <IdentityHeader s={s} contact={contact} users={users} canAssign={canAssign} aiOn={aiOn} />

      <ContactMeta
        s={s}
        contact={contact}
        addressLine={addressLine}
        omnisend={omnisend}
        band={band}
      />

      <StatusBadges
        s={s}
        lifecycleSegmentId={lifecycleSegmentId}
        rfmSegmentId={rfmSegmentId}
        reorderSegmentId={reorderSegmentId}
        wooHref={wooHref}
      />

      <MemberSegments memberSegments={memberSegments} />

      <PriorityRail data={railData} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ProfileAttributes
          customerKey={s.customerKey}
          customerType={s.customerType}
          whatsapp={s.whatsapp}
          agreedPricing={s.agreedPricing}
          accountStatusOverride={s.accountStatusOverride}
          computedStatus={s.lifecycleStage}
          canEdit={canAssign}
          customTypes={customTypes}
        />
        {canAssign ? (
          // Pre-fill is fetched on click (same path as the list-row trigger) so
          // the modal can include the contact's own name + server-decided
          // editability — the eager snapshot here couldn't carry those.
          <QuickEditContact customerKey={s.customerKey} name={contactDisplayName(s, s.customerKey)} />
        ) : null}
      </div>

      <div className="mb-4">
        <QuickActions
          customerKey={s.customerKey}
          email={s.email}
          wooCustomerId={s.wooCustomerId}
          storeUrl={creds.wooStoreUrl}
          name={contactDisplayName(s, s.customerKey)}
          clinic={contact?.company ?? null}
          phone={contact?.phone ?? null}
          canEdit={canAssign}
          canOrder={canOrder}
        />
      </div>

      <div className="mb-4 scroll-mt-20" id="send-message">
        <SendMessagePanel
          customerKey={s.customerKey}
          phone={contact?.phone ?? null}
          whatsapp={s.whatsapp}
          email={s.email}
          name={contactDisplayName(s, s.customerKey)}
          clinic={contact?.company ?? null}
          twilioConfigured={creds.twilioConfigured}
          emailConfigured={emailConfigured}
          aiConfigured={aiOn}
          canEdit={canAssign}
          storeBaseUrl={storeBaseUrl}
          topProduct={topProduct}
        />
      </div>

      <div className="mb-4">
        <TagsPanel customerKey={s.customerKey} tags={tags} />
      </div>

      <div className="mb-4">
        <AiSummaryCard
          // Remount when a fresh summary is saved (e.g. header "Regenerate AI
          // summary" + router.refresh()) so the card reflects the new content.
          key={aiSummary?.createdAt ? aiSummary.createdAt.toISOString() : "none"}
          customerKey={s.customerKey}
          initial={
            aiSummary
              ? {
                  summary: aiSummary.summary,
                  nextAction: aiSummary.nextAction,
                  model: aiSummary.model,
                  createdAt: aiSummary.createdAt ? aiSummary.createdAt.toISOString() : null,
                }
              : null
          }
          configured={aiOn}
        />
      </div>

      <OpportunitiesCard opportunities={opportunities} />

      {/* KPI row + health */}
      <KpiHealth s={s} currency={currency} health={health} />

      <Predictions s={s} currency={currency} />

      <ProfitabilityCards profitability={profitability} productMargins={productMargins} currency={currency} />

      <ComplaintsCard
        customerKey={customerKey}
        canAssign={canAssign}
        complaints={complaints}
        issues={issues}
        currency={currency}
      />

      {/* Next-best-action / overdue prompt */}
      <ReorderOverdueAlert isOverdue={isOverdue} s={s} />

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {/* Order history */}
        <OrderHistoryCard orders={orders} currency={currency} canOrder={canOrder} />

        {/* Contact + product/brand intelligence */}
        <ContactIntel
          contact={contact}
          shipContact={shipContact}
          shipAddressLine={shipAddressLine}
          addressLine={addressLine}
          topProducts={topProducts}
          topBrands={topBrands}
          currency={currency}
        />
      </div>

      {/* Per-product reorder cadence */}
      <ReorderCadence cadence={cadence} cadenceSuggestions={cadenceSuggestions} />

      {/* Product intelligence (§5) */}
      <ProductIntelligenceCard products={products} crossSell={crossSell} currency={currency} />

      {/* What this clinic actually pays, against the market rate. */}
      <PricingCard rows={pricing} currency={currency} />

      {/* Website activity (tracking) — secondary, collapsed by default */}
      <WebsiteActivitySection events={events} />

      {/* Email marketing (Omnisend) — secondary, collapsed by default */}
      <OmnisendSection omnisend={omnisend} band={band} />

      <ClinicCard clinicMates={clinicMates} contact={contact} currency={currency} />

      <MergedIdentitiesBanner mergedIdentities={mergedIdentities} />

      <PossibleDuplicatesBanner possibleDuplicates={possibleDuplicates} />

      {/* Notes & tasks (CRM workspace) */}
      <NotesTasks
        customerKey={s.customerKey}
        notes={notes}
        tasks={tasks}
        users={users}
        currentUserId={currentUserId}
        isAdmin={isAdmin}
      />

      {/* Opportunities / pipeline (§14) — hidden when the Deals plugin is off */}
      <DealsCard dealsOn={dealsOn} customerKey={s.customerKey} deals={deals} currency={currency} />

      {/* Samples & training (§23) */}
      <SamplesTraining customerKey={s.customerKey} samples={samples} training={training} canEdit={canAssign} />

      {/* Documents (§18) — secondary, collapsed by default */}
      <DocumentsSection customerKey={s.customerKey} docs={docs} configured={blobConfigured()} canEdit={canAssign} />

      {/* Unified action history (Rec 2) */}
      <ActivityHistoryCard actionEvents={actionEvents} actionActors={actionActors} />
      <StoreActivityCard events={storeActivity} />

      {/* Footer breadcrumbs — after a long scroll, orientation + a one-click way
          back up the hierarchy without hunting for the sidebar. */}
      <FooterBreadcrumbs s={s} contact={contact} />
    </div>
  );
}
