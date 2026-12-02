import { notFound, redirect } from "next/navigation";
import { resolveCustomerAlias, listMergedIdentities } from "@/lib/crm/merge";
import { getOmnisendStatus } from "@/lib/omnisend/enrich";
import { getCustomerProfile } from "@/lib/crm/customer-profile";
import { getContactContext } from "@/lib/crm/contact-context";
import { contactBrief } from "@/lib/crm/contact-brief";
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
import { isPluginEnabled, isStoreOn } from "@/lib/plugins";
import { mailboxViewer } from "@/lib/email/accounts";
import { audit } from "@/lib/audit";
import { clinicPricing } from "@/lib/analytics/pricing";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { ActionBrief } from "@/components/briefing/notices";
import { TabBar } from "@/components/briefing/chips";
import { TONE_TEXT, type Tone } from "@/components/briefing/tone";
import { buildActionHistory, actorsOf, listPushSends } from "@/lib/crm/action-history";
import { listDealsForCustomer } from "@/lib/crm/deals";
import { storeEventsForCustomer } from "@/lib/woo/store-events";
import { computeOpportunities } from "@/lib/crm/opportunities";
import { customerEvents } from "@/lib/crm/tracking";
import { SendMessagePanel } from "@/components/customers/send-message-panel";
import { isEmailConfigured } from "@/lib/messaging";
import { credentialsStatus } from "@/lib/settings";
import { renderTemplate, DEFAULT_TEMPLATES } from "@/lib/messaging/templates";
import { reorderUrl } from "@/lib/crm/store-links";
import { listDocuments, fileStorageConfigured } from "@/lib/compliance/documents";
import { listSamples } from "@/lib/crm/samples";
import { listTraining } from "@/lib/growth/training";
import { listSegments, listCustomerSegments } from "@/lib/segments/service";
import { listComplaints, recentComplaintCount } from "@/lib/crm/complaints";
import { contactDisplayName, formatDate, toNumber } from "@/lib/format";
import { engagementBand, hasEngagementSignal } from "@/lib/crm/engagement";
import { IdentityHeader } from "./components/identity-header";
import { ContactRail } from "./components/contact-rail";
import { OverviewTab } from "./components/overview-tab";
import { Predictions } from "./components/predictions";
import { ProfitabilityCards } from "./components/profitability-cards";
import { ComplaintsCard } from "./components/complaints-card";
import { OrderHistoryCard } from "./components/order-history-card";
import { ContactIntel } from "./components/contact-intel";
import { ReorderCadence } from "./components/reorder-cadence";
import { ProductIntelligenceCard } from "./components/product-intelligence-card";
import { PricingCard } from "./components/pricing-card";
import { WebsiteActivitySection } from "./components/website-activity-section";
import { OmnisendSection } from "./components/omnisend-section";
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

const DAY = 86_400_000;

/**
 * The 360's tabs.
 *
 * `?tab=` rather than client state, for three reasons that all matter here: the
 * whole page stays a server component (the base-ui Tabs in components/ui is
 * "use client" and would drag the header, the brief and the rail across the
 * boundary); every tab is linkable, so "see their pricing" is a URL; and each
 * tab can fetch only its own data, which is what turns 25 queries per render
 * into roughly a dozen.
 */
const TABS = ["overview", "orders", "products", "notes", "activity", "marketing", "documents", "deals"] as const;
type TabKey = (typeof TABS)[number];

export default async function CustomerProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const customerKey = decodeURIComponent((await params).key);
  const sp = await searchParams;
  const asked = typeof sp.tab === "string" ? sp.tab : null;

  // Merged-away identity → land on the surviving contact (its banner explains).
  const aliasTarget = await resolveCustomerAlias(customerKey);
  if (aliasTarget) redirect(`/contacts/${encodeURIComponent(aliasTarget)}`);
  // Load the viewer first: it gates the page (deactivated cookie → redirect, §19)
  // and scopes private-mailbox email in the timeline (listMessages).
  const currentUser = await requirePageUser();
  const viewer = mailboxViewer(currentUser);
  // Deals & pipeline is a plugin — with it off, skip the fetch and hide the tab.
  //
  // The plugin flag says the FEATURE exists, not that this caller may see it.
  // `support` (rank 1) is refused by /deals, /pipeline and /api/deals, and ⌘K
  // deliberately withholds deal titles and values from them (api/search/route.ts
  // names this exact omission as a bug it fixed) — but this page gated on the
  // flag alone, so walking the contact list turned the 360 into an unrestricted
  // pipeline reader for the one role barred from the pipeline everywhere else.
  // Same expression as ⌘K, on purpose. The Deals TAB inherits it: an unknown or
  // forbidden tab falls back to Overview rather than 404ing a bookmark.
  const dealsOn = (await isPluginEnabled("deals")) && atLeastRole(currentUser.role, "sales");
  const companiesPluginOn = await isPluginEnabled("companies");
  // With the Online store switch off there are no orders or products to show:
  // those tabs fall back to Overview like any other unavailable tab.
  const storeOn = await isStoreOn();
  // Overview is built entirely from orders, so with the store off it is not a
  // tab and the first remaining one (Notes & tasks) is the landing tab.
  const landing: TabKey = storeOn ? "overview" : "notes";
  const wanted = asked && (TABS as readonly string[]).includes(asked) ? (asked as TabKey) : landing;
  const storeOnlyTab = wanted === "overview" || wanted === "orders" || wanted === "products";
  const tab: TabKey = (wanted === "deals" && !dealsOn) || (!storeOn && storeOnlyTab) ? landing : wanted;

  const canAssign = currentUser.role === "admin" || currentUser.role === "sales";

  /*
   * One round of fetches, split into what the shell always needs and what only
   * the open tab needs.
   *
   * The page used to fire 25 queries on every render and hand most of the
   * results to cards the reader could not see. Documents, samples, training,
   * Omnisend, store events, push sends and clinic pricing are now paid for only
   * by the tab that shows them — which is the point of the tabs, and is what
   * stops a tab CLICK from costing a full 360 rebuild.
   */
  const [
    profile,
    currency,
    allUsers,
    notes,
    tasks,
    tags,
    aiSummary,
    deals,
    creds,
    docs,
    aiOn,
    messages,
    events,
    segments,
    memberSegments,
    recentComplaints,
    mergedIdentities,
    customTypes,
    ctx,
    emailConfigured,
    complaints,
    pricing,
    storeActivity,
    pushSends,
    samples,
    training,
    omnisend,
  ] = await Promise.all([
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
    customerEvents(customerKey, 25),
    listSegments(),
    listCustomerSegments(customerKey),
    recentComplaintCount(customerKey),
    listMergedIdentities(customerKey),
    getCustomCustomerTypes(),
    getContactContext(customerKey),
    isEmailConfigured(),
    // Tab-scoped from here down.
    tab === "orders" || tab === "activity" ? listComplaints(customerKey) : Promise.resolve([]),
    tab === "products" ? clinicPricing(customerKey, { limit: 12 }) : Promise.resolve([]),
    tab === "activity" && storeOn ? storeEventsForCustomer(customerKey, 25) : Promise.resolve([]),
    tab === "activity" ? listPushSends(customerKey) : Promise.resolve([]),
    tab === "notes" ? listSamples(customerKey) : Promise.resolve([]),
    tab === "notes" ? listTraining(customerKey) : Promise.resolve([]),
    tab === "marketing" ? getOmnisendStatus(customerKey) : Promise.resolve(null),
  ]);

  if (!profile) notFound();

  const currentUserId = currentUser.id;
  const isAdmin = currentUser.role === "admin";
  // §19 — record who viewed this customer record (append-only; never throws).
  // Gated to the landing tab: this page is force-dynamic, so auditing every
  // render would write an audit row for each tab CLICK and bury the one fact the
  // log is for — that this person opened this customer's record.
  if (tab === landing) {
    await audit({ userId: currentUser.id, action: "customer.view", entity: "customer", entityId: customerKey });
  }

  const opportunities = computeOpportunities(profile, tags, recentComplaints, storeOn);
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
  // Ordering is a different permission from editing the contact. This page has no
  // commerce gate of its own (a crm or support seat can open it), so the order
  // actions must match what the order APIs actually allow — otherwise the button
  // is there and the request 403s.
  const canOrder = storeOn && (ROLE_SETS.commerceSalesUp as readonly string[]).includes(currentUser.role);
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

  const storeBaseUrl = creds.wooStoreUrl ?? null;
  const topProduct = products[0]
    ? { id: products[0].productId, slug: null as string | null, name: products[0].productName }
    : null;
  const reorderTpl = DEFAULT_TEMPLATES.find((t) => t.key === "reorder")?.body ?? "";
  const person = contactDisplayName(s, s.customerKey);
  const firstNameForMsg = person.split(" ")[0] || person;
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

  /* ---- the brief ---------------------------------------------------------- */
  // Day boundaries are Europe/London (the store clock), not server-local UTC, so
  // "overdue"/"today" match what the user sees (audit #25).
  const today = londonToday();
  const startOfDay = londonDayStart(today)?.getTime() ?? 0;
  const endOfDay = londonDayAfter(today)?.getTime() ?? startOfDay + DAY;
  const openTasks = tasks.filter((t) => t.status === "open");
  const overdueTaskCount = openTasks.filter((t) => t.dueAt && new Date(t.dueAt).getTime() < startOfDay).length;

  // "Last contact" is the newer of the last thing they SENT us and the last time
  // they were on the site. Outbound is deliberately excluded: a marketing email
  // we sent is not evidence that anyone has spoken to this account.
  const ms = (v: string | Date | null | undefined) => (v ? new Date(v).getTime() : 0);
  const lastInbound = messages.find((m) => m.direction === "in" && m.createdAt);
  const lastWebEvent = events.find((e) => e.createdAt);
  const lastContactTs = Math.max(ms(lastInbound?.createdAt), ms(lastWebEvent?.createdAt));
  const lastContactDays =
    lastContactTs > 0 ? Math.max(0, Math.round((endOfDay - lastContactTs) / DAY) - 1) : null;

  // The most overdue product with a cadence of its own — what the brief calls
  // about, and what the "viewed the page" clause is tied to.
  const overdueRows = products
    .filter((p) => (p.intervalsCount ?? 0) >= 2 && p.dueStatus === "overdue" && p.predictedNextAt)
    .map((p) => ({ p, late: Math.round((startOfDay - new Date(p.predictedNextAt as string).getTime()) / DAY) }))
    .sort((a, b) => b.late - a.late);
  const worst = overdueRows[0] ?? null;
  const viewsOfWorst = worst
    ? (ctx.productViews.find((v) => v.productId === worst.p.productId)?.views ?? 0)
    : 0;

  const since180 = startOfDay - 180 * DAY;
  const recentIssues = issues.filter((o) => (o.dateCreated ? new Date(o.dateCreated).getTime() >= since180 : false)).length;

  const brief = contactBrief({
    name: contact?.company || person,
    ordersCount: orders.length,
    reorderStatus: s.reorderStatus,
    daysUntilDue: toNumber(s.daysUntilDue),
    cycleDays: toNumber(s.medianInterpurchaseDays),
    recencyDays: toNumber(s.recencyDays),
    predictedNextLabel: s.predictedNextOrderAt ? formatDate(s.predictedNextOrderAt) : null,
    overdueProduct: worst
      ? { name: worst.p.productName ?? `#${worst.p.productId}`, daysLate: worst.late, viewsLastWeek: viewsOfWorst }
      : null,
    healthStatus: health.status,
    lifecycleStage: s.lifecycleStage,
    storeOn,
    issueCount: recentIssues,
    complaintCount: recentComplaints,
    hasOwner: s.ownerUserId != null,
  });

  /* ---- tabs --------------------------------------------------------------- */
  const href = (t: TabKey) => `/contacts/${encodeURIComponent(customerKey)}?tab=${t}`;
  const tabs: { key: string; label: string; href: string; count?: number | null }[] = [
    ...(storeOn
      ? [
          { key: "overview", label: "Overview", href: href("overview") },
          { key: "orders", label: "Orders", href: href("orders"), count: orders.length },
          { key: "products", label: "Products & cadence", href: href("products") },
        ]
      : []),
    { key: "notes", label: "Notes & tasks", href: href("notes"), count: notes.length + tasks.length },
    { key: "activity", label: "Activity", href: href("activity") },
    { key: "marketing", label: "Marketing", href: href("marketing") },
  ];
  if (fileStorageConfigured() || docs.length > 0) {
    tabs.push({ key: "documents", label: "Documents", href: href("documents"), count: docs.length });
  }
  if (dealsOn) tabs.push({ key: "deals", label: "Deals", href: href("deals"), count: deals.length });

  const actionEvents =
    tab === "activity"
      ? buildActionHistory({ orders: storeOn ? orders : [], notes, tasks, messages, deals, webEvents: events, pushSends, complaints, currency })
      : [];

  return (
    <div className="flex flex-col gap-5">
      <SetBreadcrumb label={person} />

      <IdentityHeader
        s={s}
        contact={contact}
        health={health}
        users={users}
        canAssign={canAssign}
        canOrder={canOrder}
        lifecycleSegmentId={lifecycleSegmentId}
        rfmSegmentId={rfmSegmentId}
        reorderSegmentId={reorderSegmentId}
        wooHref={wooHref}
        addressLine={addressLine}
        storeUrl={storeBaseUrl}
        aiOn={aiOn}
        storeOn={storeOn}
      />

      {/* Identity alerts sit directly under the identity, on every tab — they
          are about WHO this record is, not about anything inside a tab. */}
      <MergedIdentitiesBanner mergedIdentities={mergedIdentities} />
      <PossibleDuplicatesBanner possibleDuplicates={possibleDuplicates} />

      <ActionBrief
        eyebrow={brief.eyebrow}
        sentence={
          <>
            <span className="font-medium">{brief.lead}</span>
            {brief.rest ? <> {brief.rest}</> : null}
          </>
        }
        cells={[
          {
            key: "tasks",
            label: "Open tasks",
            value: (
              <>
                {openTasks.length}
                {overdueTaskCount > 0 ? (
                  <span className={`ml-1.5 text-xs font-medium ${TONE_TEXT.risk}`}>
                    · {overdueTaskCount} overdue
                  </span>
                ) : null}
              </>
            ),
          },
          {
            key: "contact",
            label: "Last contact",
            value:
              lastContactDays == null ? (
                <a href="#send-message" className="hover:underline">
                  Never
                </a>
              ) : lastContactDays === 0 ? (
                "Today"
              ) : (
                `${lastContactDays} day${lastContactDays === 1 ? "" : "s"}`
              ),
          },
          ...(storeOn
            ? [
              {
                key: "health",
                label: "Health",
                value: health.status,
                tone: (health.status === "At risk" || health.status === "Churned" ? "risk" : health.status === "Needs attention" ? "warn" : "ok") as Tone,
              },
              ]
            : []),
        ]}
      />

      <TabBar tabs={tabs} active={tab} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {tab === "overview" ? (
            <OverviewTab
              s={s}
              contact={contact}
              currency={currency}
              profitability={profitability}
              ctx={ctx}
              products={products}
              orders={orders}
              clinicMates={clinicMates}
              canOrder={canOrder}
              storeOn={storeOn}
              todayMs={startOfDay}
            />
          ) : null}

          {tab === "orders" && storeOn ? (
            <div className="flex flex-col gap-4">
              {/* Where the goods actually go, which is not always the billing
                  address in the header — resolved from the latest order's own
                  shipping block, falling back to the contact record. */}
              {shipAddressLine || addressLine ? (
                <p className="text-sm text-muted-foreground">
                  Ships to{" "}
                  <span className="font-medium text-foreground">
                    {shipContact?.company ? `${shipContact.company}, ` : ""}
                    {shipAddressLine || addressLine}
                  </span>
                </p>
              ) : null}
              <OrderHistoryCard orders={orders} currency={currency} canOrder={canOrder} />
              <ComplaintsCard
                customerKey={customerKey}
                canAssign={canAssign}
                complaints={complaints}
                issues={issues}
                currency={currency}
              />
            </div>
          ) : null}

          {tab === "products" && storeOn ? (
            <div className="flex flex-col gap-4">
              <ReorderCadence cadence={cadence} cadenceSuggestions={cadenceSuggestions} />
              <ContactIntel topProducts={topProducts} topBrands={topBrands} currency={currency} />
              <ProductIntelligenceCard products={products} crossSell={crossSell} currency={currency} />
              <PricingCard rows={pricing} currency={currency} />
              <ProfitabilityCards
                profitability={profitability}
                productMargins={productMargins}
                currency={currency}
              />
              <Predictions s={s} currency={currency} />
            </div>
          ) : null}

          {tab === "notes" ? (
            <div className="flex flex-col gap-4">
              <NotesTasks
                customerKey={s.customerKey}
                notes={notes}
                tasks={tasks}
                users={users}
                currentUserId={currentUserId}
                isAdmin={isAdmin}
              />
              <SamplesTraining
                customerKey={s.customerKey}
                samples={samples}
                training={training}
                canEdit={canAssign}
              />
            </div>
          ) : null}

          {tab === "activity" ? (
            <div className="flex flex-col gap-4">
              <ActivityHistoryCard actionEvents={actionEvents} actionActors={actorsOf(actionEvents)} />
              {storeOn ? (
                <StoreActivityCard events={storeActivity} />
              ) : (
                // The Orders tab (which held the complaint log) is hidden with
                // the store; complaints are CRM data, so they live here instead.
                <ComplaintsCard
                  customerKey={customerKey}
                  canAssign={canAssign}
                  complaints={complaints}
                  issues={[]}
                  currency={currency}
                />
              )}
              <WebsiteActivitySection events={events} />
            </div>
          ) : null}

          {tab === "marketing" ? <OmnisendSection omnisend={omnisend} band={band} /> : null}

          {tab === "documents" ? (
            <DocumentsSection
              customerKey={s.customerKey}
              docs={docs}
              configured={fileStorageConfigured()}
              canEdit={canAssign}
            />
          ) : null}

          {tab === "deals" ? (
            <DealsCard dealsOn={dealsOn} customerKey={s.customerKey} deals={deals} currency={currency} />
          ) : null}
        </div>

        <ContactRail
          s={s}
          health={health}
          opportunities={opportunities}
          tasks={tasks}
          memberSegments={memberSegments}
          tags={tags}
          band={band}
          customTypes={customTypes}
          canAssign={canAssign}
          aiSummary={
            aiSummary
              ? {
                  summary: aiSummary.summary,
                  nextAction: aiSummary.nextAction,
                  model: aiSummary.model,
                  createdAt: aiSummary.createdAt ? aiSummary.createdAt.toISOString() : null,
                }
              : null
          }
          aiOn={aiOn}
          startOfDayMs={startOfDay}
          storeOn={storeOn}
        />
      </div>

      {/* The header's "Message" button lands here. Kept below the tabs so it is
          reachable from every one of them. */}
      <div id="send-message" className="scroll-mt-32">
        <SendMessagePanel
          customerKey={s.customerKey}
          phone={contact?.phone ?? null}
          whatsapp={s.whatsapp}
          email={s.email}
          name={person}
          clinic={contact?.company ?? null}
          twilioConfigured={creds.twilioConfigured}
          emailConfigured={emailConfigured}
          aiConfigured={aiOn}
          canEdit={canAssign}
          storeBaseUrl={storeOn ? storeBaseUrl : null}
          topProduct={storeOn ? topProduct : null}
        />
      </div>

      <FooterBreadcrumbs s={s} contact={contact} companiesEnabled={companiesPluginOn} />
    </div>
  );
}
