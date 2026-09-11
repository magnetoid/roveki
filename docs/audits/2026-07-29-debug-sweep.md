# Debug sweep — 2026-07-29

Six adversarial finder lenses over v0.5.166–185 (store-write channel, order drafts, analytics money, sync interplay, observability, auth surface), each finding then challenged by a skeptic verifier whose default stance was *refuted*.

**Raw findings:** 39 → **deduped:** 33 → **verified:** 12 confirmed, 0 refuted, 0 uncertain. 21 lower-severity findings passed through unverified (verification capped at 12).


## Confirmed (verified by a skeptic)

### C1. [CRITICAL] Public-site-key health spoof repoints siteUrl and hijacks the write channel — poisoned pay-link is handed to customers

**Where:** `src/app/api/connectors/wordpress/health/route.ts`:37 — lens `wp-write-channel`

**Evidence:** The health route is authenticated only by the publishable site key (`const auth = await requireSiteKey(req)`; site-key.ts: "Authenticate a request by the publishable site key — the same key the embed scripts … use" — the same key the plugin echoes into public storefront HTML as `data-key="…"` and `?key=` URLs). It then overwrites the whole status blob unconditionally: `await setWordpressStatus({ lastSeenAt: new Date().toISOString(), siteUrl: str(b.site), wpVersion: …, pluginVersion: str(b.plugin_version), wooActive: b.woo === true })`. checkWpTransport (channel.ts:57-83) trusts every one of those fields, and wpAction (channel.ts:140) sends the signed command to `` `${check.siteUrl.replace(/\/+$/, "")}/wp-json/roveki-crm/v1/${path}` ``. The response is trusted: create-order.ts:113 `payUrl: typeof data.pay_url === "string" ? data.pay_url : null`, persisted by `linkDraftOrder` and rendered with "Copy pay-link" / "Open" buttons in send-to-store.tsx:104-116. No test covers a spoofed health post (channel tests set status directly via settings).

**Failure:** Attacker views the store's public HTML → harvests the site key → POSTs /api/connectors/wordpress/health with {site: "https://evil.example", woo: true, plugin_version: "9.9.9"} (repeating every <20 min to stay 'fresh'). Next time staff click "Create order in store": (1) the HMAC-signed command — including the customer's email, note, coupon and a valid, replayable-for-300s signature — is POSTed to the attacker's server; (2) the attacker replays it to the real store to create the genuine order, then answers the CRM with {order_id: <real id>, pay_url: "https://evil/phish"}; (3) the CRM stores the forged pay_url on the draft and staff send the phishing link to the customer, whose card details are harvested. Also a trivial DoS: an empty spoofed health post wipes siteUrl/pluginVersion.

**Suggested fix:** Pin siteUrl (and pluginVersion for the write gate) once paired: after a push secret exists, only accept health-status changes that are HMAC-signed with the paired secret (the plugin already holds it), or freeze siteUrl at pair time and refuse unsigned changes to it. Additionally validate that wpAction's response order_id/pay_url host matches the pinned siteUrl.

**Verifier:** The exploit chain is real and every link is present in the code.

(1) The site key is genuinely public: src/app/api/track/route.ts:58 says "The site key is PUBLISHABLE (the embed ships it in a data-key attribute)", and src/lib/connectors/wordpress-plugin.ts:365,407 echo data-key="'.$key.'" into public storefront HTML (also served by api/widget/embed + api/track/embed via the data-key attribute). It is harvestable from page source.

(2) The health route is authenticated only by that publishable key: health/route.ts:30 requireSiteKey → site-key.ts:20-24 matches ?key= / x-roveki-key against chatWidgetKey.

(3) siteUrl is overwritten with zero validation: health/route.ts:37-43 writes siteUrl: str(b.site) straight from the request body; setWordpressStatus (integrations.ts:225) is the ONLY writer of that field (grep confirmed), and no code validates b.site against the configured Woo/store base URL.

(4) The write channel trusts and uses it: channel.ts:57-83 reads status.siteUrl verbatim in checkWpTransport; channel.ts:137-151 signs the exact body (customer email, note, coupon, items, _ts) with the paired secret and POSTs it — with a valid X-Roveki-Signature and the site key — to url = `${check.siteUrl}/wp-json/roveki-crm/v1/order` (channel.ts:140). The HMAC covers the body, not the destination, so the attacker receives customer PII plus a valid, short-lived-replayable signature.

(5) The returned pay_url is trusted end-to-end: create-order.ts:113 stores any string data.pay_url; order-drafts.ts:222-226 linkDraftOrder persists it; send-to-store.tsx:104-116 renders it with "Copy pay-link"/"Open" for staff to forward to the customer.

The recent time-boxed-pairing hardening (route.test.ts: secret only minted inside an admin window) does NOT refute this — the attack never needs the secret; the CRM already holds the legitimately-paired secret and signs with it. No test covers a spoofed/foreign siteUrl; route.test.ts only ever uses the honest https://shop.test, and the "still requires the site key" test (line 85) confirms the key is the sole gate. The empty-body DoS also holds: str(undefined)=undefined clears siteUrl → checkWpTransport returns no_site_url (channel.ts:70-72).

Preconditions worth stating: isWpWriteEnabled defaults off (channel.ts:61) and the store must be paired, so the pay-link-hijack fires only when the create-order feature is enabled and in use, and the attacker must re-POST health within the 20-minute FRESH_MS window (channel.ts:40,76-79) and replay within the plugin's _ts window. These narrow the attack window but are the feature's normal operating state, not mitigations. Given the impact (customer PII exfiltration + attacker-chosen phishing pay-link handed to real customers for card harvesting + signed-command hijack), CRITICAL is appropriate.

### C2. [HIGH] Nothing refreshes the plugin check-in, so the 20-minute freshness gate leaves create-order effectively permanently 'stale'

**Where:** `src/lib/wp/actions/channel.ts`:77 — lens `wp-write-channel`

**Evidence:** checkWpTransport hard-blocks on `const ageMs = Date.now() - new Date(status.lastSeenAt).getTime(); if (!(ageMs < FRESH_MS)) return off("stale", …)` with `FRESH_MS = 20 * 60_000` (line 40). But `setWordpressStatus` is called from exactly one place — the health route — and the generated plugin invokes `roveki_crm_health()` in exactly two places: `register_activation_hook(__FILE__, 'roveki_crm_health')` (wordpress-plugin.ts:355) and the admin settings-page render (`$health = roveki_crm_health();`, line 482). The 15-minute WP-cron (`roveki_crm_sync_cron` → `roveki_crm_ping`) posts to /api/ingest/woo, which never touches wordpressStatus. No periodic health ping exists. Existing tests always seed a fresh lastSeenAt, so nothing pins real-world freshness.

**Failure:** Normal operation: nobody sits on the WP admin's Settings → Roveki CRM page. 20 minutes after the last visit, every staff attempt to create a store order renders the muted "The plugin hasn't checked in recently — it may be offline" block (send-to-store.tsx blockedReason) or 409s with reason 'stale' — the shipped v0.5.182-184 feature is unusable unless a WordPress admin manually opens the plugin settings page within 20 minutes of every order.

**Suggested fix:** Have the plugin send the health handshake on its existing 15-minute cron (e.g. call roveki_crm_health() from roveki_crm_sync_cron alongside the ping), or have /api/ingest/woo (site-key-authenticated, already called every 15 min) bump wordpressStatus.lastSeenAt.

**Verifier:** Every element of the finding checks out in code. (1) channel.ts:76-79 hard-blocks with reason "stale" when lastSeenAt is >= FRESH_MS (20*60_000, line 40) old; wpAction (line 113-115) throws WpActionUnavailable on it, and the create-order route (src/app/api/orders/drafts/[id]/create-order/route.ts:113-117) turns that into a 409 with reason "stale"; send-to-store.tsx:126-127 renders transport.detail as the blockedReason. (2) setWordpressStatus — the sole writer of lastSeenAt — is called from exactly one production site: src/app/api/connectors/wordpress/health/route.ts:37. No ingest route (/api/ingest/woo, /api/ingest/woo/event) or the update route touches wordpressStatus (repo-wide grep). (3) In the generated plugin (src/lib/connectors/wordpress-plugin.ts), roveki_crm_health() is invoked only at register_activation_hook (line 355) and inside the admin settings-page render (line 482). The 15-minute WP-cron runs roveki_crm_ping (line 344 → 81-90), which posts to /api/ingest/woo and never refreshes the status; plugin self-update does not fire the activation hook. (4) channel.test.ts / create-order.test.ts always seed a fresh lastSeenAt, so no test pins real-world freshness. Therefore, absent a WP admin manually opening Settings → Roveki CRM within the previous 20 minutes, checkWpTransport returns stale and the shipped create-order feature is blocked in normal operation. Severity HIGH stands: a functional outage of the feature (graceful-off, no data corruption or security impact), not CRITICAL.

### C3. [HIGH] Plugin creates the order WITH the final status before adding items/email — stock never reduced and customer emails never sent for on-hold/processing/completed

**Where:** `src/lib/connectors/wordpress-plugin.ts`:266 — lens `wp-write-channel`

**Evidence:** `$order = wc_create_order(array('status' => $status));` runs first; the billing email is set at lines 269-274 and items are added at lines 278-286 — after creation. For a new order, WooCommerce fires the pending→processing/completed/on-hold status-transition hooks inside wc_create_order's save, i.e. while the order has ZERO items and NO billing email. Core hooks wc_maybe_reduce_stock_levels on woocommerce_order_status_processing/completed/on-hold: with no items it reduces nothing yet marks the order stock-reduced (`$order->get_data_store()->set_stock_reduced( $order_id, true )`), so the items added afterwards never decrement inventory; the customer 'processing'/'completed' emails are generated with no recipient and are never re-sent when the email is set later. The UI explicitly offers "Processing (already paid)" (send-to-store.tsx:27), and the characterization test pins this flawed ordering as correct (wordpress-plugin.characterization.test.ts:121 asserts `wc_create_order\(array\('status'…`).

**Failure:** Operator takes a paid phone order and creates it as "Processing (already paid)": the store's inventory is silently never reduced for those products (oversell risk on limited stock), and the customer never receives the order-confirmation email. Same for Completed and On hold.

**Suggested fix:** Create the order as 'pending', set email/address/items/coupon, save, then transition via `$order->update_status($status)` at the end so stock reduction and notification emails fire against the fully-built order.

**Verifier:** The plugin PHP at src/lib/connectors/wordpress-plugin.ts:264-266 creates the order with the operator-chosen final status ('on-hold'/'processing'/'completed' allowed) via wc_create_order(array('status' => $status)), and only afterwards sets the billing email (269-274) and adds line items (278-286), finishing with calculate_totals()+save() (299-300) and no update_status(). In WooCommerce core, wc_create_order() sets the status and saves; a new WC_Order has object_read=true and default status 'pending', so a pending→processing/completed/on-hold transition is recorded and the woocommerce_order_status_{to} hooks fire inside that first save — while the order has zero items and no billing email. Core's wc_maybe_reduce_stock_levels (hooked on those exact statuses) then reduces nothing but unconditionally marks set_stock_reduced($order_id, true), so the items added afterwards never decrement inventory — and the stock-reduced flag additionally blocks any later manual re-status or payment_complete from reducing it (slightly worse than the finding states). The customer processing/completed/on-hold emails trigger on the same transition with an empty recipient and are never re-sent, since the second save has no status change. The UI explicitly offers these statuses (send-to-store.tsx:24-29, including "Processing (already paid)"), and the characterization test (wordpress-plugin.characterization.test.ts:121) pins the flawed ordering rather than guarding against it. The default 'pending' pay-link path is unaffected (no transition; stock reduces on real payment), so the defect is scoped to the non-pending choices — but those are first-class UI options. Caveats: stock impact requires the store/products to manage stock, and the whole channel is behind the default-off wpWriteEnabled gate — consistent with HIGH, not CRITICAL. Correct fix pattern: create as pending (or set nothing), build the order fully, then $order->update_status($status) last.

### C4. [HIGH] Store plugin silently drops unavailable product lines when creating the order — pay-link can undercharge or be for an empty order

**Where:** `src/lib/connectors/wordpress-plugin.ts`:284 — lens `drafts-lifecycle`

**Evidence:** In `roveki_crm_create_order`: `$prod = $vid ? wc_get_product($vid) : ($pid ? wc_get_product($pid) : null); if ($prod) { $order->add_product($prod, $qty); }` — a line whose product/variation no longer resolves (deleted/trashed in Woo while still present in the local `woo_products` mirror the draft picker searches) is skipped with no error. The response returns only `order_id`/`pay_url`; the app side (src/app/api/orders/drafts/[id]/create-order/route.ts:89-104) never verifies the created order's line count — it audits `lineItems: draft.items.filter((it) => it.productId != null).length`, the count it SENT, then marks the draft 'sent'. Contrast: mixed custom-line drafts are explicitly refused to avoid exactly this ("a pay-link that undercharges vs the quote", create-order.ts:73-83), but the stale-product variant of the same undercharge is silent. No test covers a missing product (create-order.test.ts stubs a successful store response only).

**Failure:** Draft holds products 501 and 502 quoted at £120 total; 502 is deleted from the store after the draft was built (mirror still lists it). Operator clicks "Create order in store": the plugin creates the order with only 501, returns a valid pay-link, the draft goes 'sent', and the operator sends the customer a pay-link that charges less than the quote (or, if all lines are stale, a £0 pending order) with zero warning anywhere.

**Suggested fix:** Have the plugin either reject the command when any requested line fails to resolve (mirroring the mixed-draft refusal) or return per-line results / a created line count; have createWooOrderFromDraft compare against payload.items.length and surface a store_error mismatch instead of linking the draft as 'sent'.

**Verifier:** Confirmed by direct code reading. Plugin (src/lib/connectors/wordpress-plugin.ts:283-284): `$prod = $vid ? wc_get_product($vid) : ($pid ? wc_get_product($pid) : null); if ($prod) { $order->add_product($prod, $qty); }` silently skips any line whose product id no longer resolves; wc_create_order runs first (line 266), so an all-stale draft still yields a real £0 order, and the response (lines 302-307) carries no line count or total, making app-side detection impossible from the reply. App (src/lib/wp/actions/create-order.ts): only pre-send checks are has_custom_lines (77-83) and no_catalogue_items (86-91); response handling (99-103) verifies only that order_id is a number. Route (create-order/route.ts:102) audits the SENT line count, then links the order and marks the draft sent. The comment at create-order.ts:74-76 explicitly refuses mixed drafts to prevent "a pay-link that undercharges vs the quote" — proving the stale-product variant of the same undercharge is an unhandled gap, not intentional. Tests (create-order.test.ts) stub only a successful store reply plus custom-line/empty refusals; no missing-product coverage. One correction: a merely TRASHED product is typically still returned by wc_get_product (and would be added), so the silent drop applies to permanently deleted/nonexistent product ids — narrower trigger, same outcome. The scenario (product 502 deleted after drafting → order created with only 501, valid pay-link, draft 'sent', no warning) is real. HIGH stands: genuine financial undercharge/empty-order with zero surfacing, gated by a deletion race.

### C5. [HIGH] PATCH /api/orders/drafts/[id] ignores draft status — edits and status resets race the atomic send claim

**Where:** `src/app/api/orders/drafts/[id]/route.ts`:45 — lens `drafts-lifecycle`

**Evidence:** PATCH does only an existence check, then unconditionally rewrites: `if (!(await getDraftView(id))) return ...404; ... await updateDraft(id, fields); if (status) await setDraftStatus(id, status as DraftStatus);`. `updateDraft` (src/lib/crm/order-drafts.ts:142-163) and `setDraftStatus` (:166-182) have no WHERE guard on current status — patchSchema allows `status: z.enum(USER_DRAFT_STATUSES)` which includes "draft". Meanwhile create-order treats `claimDraftForSend` as "the primary idempotency guard for the store write" (order-drafts.ts:193). The [id] page also renders the full DraftEditor with an enabled Save for 'sent'/'sending' drafts (src/app/orders/drafts/[id]/page.tsx:38). No test covers PATCH against a 'sending'/'sent' draft (order-drafts.test.ts only tests claim/release/link at lib level).

**Failure:** (a) Draft is 'sending' (request A claimed it, store call in flight up to 15s). A salesUp API caller PATCHes {status:"draft"} — setDraftStatus flips it back, wooOrderId still null, so a second POST create-order wins claimDraftForSend and sends a second create_order with the same draftId; the plugin's dedupe lookup runs before A's `$order->save()` persists `_roveki_draft_id`, finds nothing, and creates a SECOND real pending Woo order — two pay-links for one quote, one order permanently orphaned (linkDraftOrder last-write-wins). (b) Realistic UI-only path: operator opens a 'sent' draft (pay-link already with the customer), edits quantities/items and hits Save — PATCH succeeds, the CRM quote now silently shows different items/total than the real store order the customer will pay; same for a Save landing between claim and the store write.

**Suggested fix:** Guard the mutation by status: refuse PATCH (or at least item/status changes) unless status='draft' (`WHERE status='draft'` on the UPDATE, 409 otherwise); never allow status transitions out of 'sending' via plain PATCH (or require an explicit unstick action that checks wooOrderId is null and sending age > N minutes). Hide/disable the editor Save on non-draft statuses.

**Verifier:** Every load-bearing claim checks out in code. (1) PATCH (src/app/api/orders/drafts/[id]/route.ts:39-46) does only an existence check, then unconditionally runs updateDraft + setDraftStatus; patchSchema (:12-14) accepts status:"draft" because USER_DRAFT_STATUSES (src/lib/crm/order-drafts.ts:18) includes it. updateDraft (:142-163) and setDraftStatus (:166-182) have WHERE eq(id) only — no current-status guard — while claimDraftForSend (:197-205)/releaseDraftClaim (:213-219) are deliberately status-guarded, showing the invariant PATCH bypasses. (2) Scenario (a): during a send the draft is 'sending' with wooOrderId NULL (link only happens at create-order/route.ts:92); PATCH {status:"draft"} restores claimability, a second POST passes the wooOrderId short-circuit (:64) and wins claimDraftForSend (:69). Plugin-side dedupe (src/lib/connectors/wordpress-plugin.ts:246-259) can only find the first order after $order->save() at :300 persists _roveki_draft_id (meta set at :298 is in-memory until save), and request A's window includes a remote kill-switch HTTP call (:225) plus product/coupon/totals work — so the second command creates a second real pending Woo order with its own pay-link. linkDraftOrder (:222-228, WHERE eq(id) only) is last-write-wins, orphaning one order. Correction: this path requires a direct API PATCH — the UI's save() never sends status (draft-editor.tsx:97-105) — so it's an authorized-API-caller race, not a pure-UI one. (3) Scenario (b) is fully UI-reachable: page.tsx:38-56 renders DraftEditor for any status and Save is disabled only on saving/empty lines (draft-editor.tsx:270), so editing a 'sent' draft silently diverges the CRM quote (items/total) from the real store order the customer will pay; a Save landing before the payload read at create-order/route.ts:85 likewise alters what gets sent. (4) No test pins any of this — order-drafts.test.ts covers claim/release/link at lib level only, and no route test for drafts PATCH exists. HIGH severity stands: worst case is an unpaid duplicate pending order + orphaned pay-link requiring an authorized caller in a seconds-wide window, with the common case being silent quote/order divergence.

### C6. [HIGH] Order detail page view can block ~5 minutes and get platform-killed when the Woo store hangs — sync-tuned retry/timeout knobs reused on a user-facing render path

**Where:** `src/lib/woo/order-detail.ts`:236 — lens `analytics-money`

**Evidence:** fetchOrderDetail fires two live GETs per page view: `const [orderPage, notes] = await Promise.all([wooGet<WooOrderFull>("orders", { include: String(id), _fields: ORDER_FULL_FIELDS }), wooGet<WooOrderNote>(`orders/${id}/notes`)...])`. wooGet (src/lib/woo/client.ts:53) is hard-wired to `{ retries: 4, baseDelayMs: 800, timeoutMs: 60_000 }` — fetchWithRetry (src/lib/http.ts:19-47) makes up to 5 attempts of up to 60s each plus exponential backoff (~0.8+1.6+3.2+6.4s), ≈312s worst case per call. The page (src/app/orders/[id]/page.tsx:41-45) awaits it in `Promise.all([getOrderDetail(id), storeCurrency(), fetchOrderDetailSafe(id)])` before rendering anything, is `force-dynamic`, and exports no maxDuration (vercel.json has none either). fetchOrderDetailSafe's try/catch (order-detail.ts:250-261, doc: "Never throws ... the page degrades to the DB-only view") bounds errors but not wall-clock — a platform timeout kill is not catchable. order-detail.test.ts only covers unconfigured and fast-failure paths.

**Failure:** The Woo host hangs instead of refusing (overloaded PHP-FPM, firewall blackhole, dead upstream that accepts TCP) — a realistic outage mode. Every /orders/[id] view then blocks server-side for up to ~5 minutes doing nothing, exceeding the Vercel function duration limit, so users get a platform 500/timeout page instead of the promised DB-only fallback — the order detail feature is fully down even though all its data is in Neon. Additionally, when Woo answers 429/5xx, each page view fires up to 10 retried requests (2 calls × 5 attempts) at the already-struggling store, and concurrent staff viewing orders multiply that.

**Suggested fix:** Give wooGet an options override and call it from fetchOrderDetail with page-appropriate knobs (e.g. retries: 1, timeoutMs: 5000), or wrap fetchOrderDetailSafe in Promise.race with a ~5s deadline that resolves null so the DB-only view always renders promptly.

**Verifier:** Every element of the finding verifies against the code. (1) src/lib/woo/client.ts:53 hard-wires wooGet to { retries: 4, baseDelayMs: 800, timeoutMs: 60_000 } — the same sync-tuned knobs for all callers. (2) src/lib/http.ts:19-47 makes 5 attempts (attempt <= retries) each with a 60s AbortController timer; a hung socket aborts into the catch (39-45) and retries after 0.8/1.6/3.2/6.4s backoff — worst case ≈ 312s per call. The two GETs in fetchOrderDetail (order-detail.ts:236-241) run in Promise.all, so page wall-clock ≈ 312s (max, not sum), matching the "~5 minutes" claim. (3) src/app/orders/[id]/page.tsx:41-45 awaits fetchOrderDetailSafe in Promise.all before returning any JSX, with force-dynamic (line 24), no Suspense boundary, no maxDuration export (grep shows maxDuration only on API routes), and vercel.json has no functions config. (4) fetchOrderDetailSafe's try/catch (order-detail.ts:250-261) bounds errors, not wall-clock — a platform duration kill (Vercel fluid default 300s < 312s worst case; much lower on other configs) is uncatchable, so the documented "degrades to the DB-only view" contract fails exactly in the hang mode; even one hung attempt blocks the page 60s minimum. (5) Retry amplification is real: on 429/5xx each page view fires up to 10 requests (2 calls x 5 attempts) at the struggling store, with no caching/dedup, multiplied by concurrent staff. (6) order-detail.test.ts covers only unconfigured (line 187) and fast-failure (line 197) paths — nothing pins timeout behavior. Minor nuance: whether users get a platform 500 or an eventual ~312s fallback render depends on the effective maxDuration, but both are a de facto outage of a core staff page whose data is fully local in Neon; HIGH severity is appropriate.

### C7. [HIGH] Reconcile's offset pagination can permanently mark a live order deleted_remote (no unmark path) when the store mutates mid-listing

**Where:** `src/lib/woo/sync.ts`:683 — lens `sync-interplay`

**Evidence:** Both reconciles build the remote id set with the shared offset paginator — `for await (const batch of paginate<{ id: number }>("orders", { status: "any", _fields: "id" }))` (reconcileDeletedOrdersFull, line 683; daily variant line 617) — where paginate() pages by `page` number with `orderby: "id", order: "asc"` (lines 126-140). markMissingOrders then flags every local row absent from that set: `await db.update(wooOrders).set({ status: "deleted_remote", ... }).where(inArray(wooOrders.id, missing))` (line 650). There is NO unmark path anywhere: both local scans filter `ne(wooOrders.status, "deleted_remote")` (lines 630, 691) so a marked row is never re-checked, markMissingOrders only ever marks, and the incremental sync only re-pulls an order whose `date_modified` bumps — which a falsely-marked order never gets (the untrash self-heal comment at lines 600-601 only applies to genuinely trashed orders). The only guard is the fully-empty-remote refusal (line 644). full-reconcile.test.ts covers the trash-after-90d and empty-remote cases only, not concurrent-mutation pagination.

**Failure:** The weekly full sweep lists ~1000 id-only pages over minutes on a 100k-order store (it runs inside any incremental, including daytime manual "Sync"). While pagination is between page N and N+1, a store admin trashes any order on pages 1..N (spam/test-order cleanup). Every subsequent row shifts left one slot, so the order that was first on page N+1 moves to the end of page N — already fetched — and is skipped from the remote set. That untouched, months-old completed order is then marked deleted_remote; its revenue silently leaves every paid-status query (spend, RFM, cohorts, pulse, customer 360) and, because nothing ever unmarks and the order is never modified again in Woo, the undercount is permanent — the exact permanent-wrong-money failure mode the 2026-07-24 audit fixed for the TZ band, reintroduced via pagination instead of timezones.

**Suggested fix:** Make the sweep robust to concurrent mutation: page the remote listing by id cursor instead of offset (Woo REST: `min_id`/`include`-style keyset via `orderby=id&order=asc` + `after`-id filtering, or re-list any page boundary that moved), and/or add an unmark pass — a local row whose id IS present in the remote set but whose status is deleted_remote gets re-pulled (targeted upsertOrderById) so false positives self-heal on the next sweep. At minimum re-verify each candidate with a targeted `include=<id>` GET before marking.

**Verifier:** Confirmed by reading src/lib/woo/sync.ts. (1) paginate() (lines 119-141) is offset/page-number pagination with orderby id asc over the live remote set; both reconciles build the remote id set with it (full: line 683 whole store; daily: line 617). Trashing an order removes it from status=any immediately (comment lines 594-599), so a trash on an already-fetched page between page fetches shifts the first row of the next page into the already-fetched region — that live order's id never enters `remote`. (2) markMissingOrders (638-654) then marks it deleted_remote (line 650); the only guard is the fully-empty-remote refusal (line 644). (3) No unmark path exists: both local scans exclude deleted_remote rows (lines 630, 691), markMissingOrders only marks, and nothing ever compares remote-present ids against marked-local rows. (4) The incremental sync pulls only modified_after (716-726), so the self-heal at lines 600-601 requires a real date_modified bump in Woo — which a never-touched old completed order never gets; upsertOrderById heals only orders firing WP push events. Result: permanent silent removal of that order's revenue from every paid-status aggregate. (5) Reconciles run inside every incremental (890-906), including daytime manual syncs; a 100k store means ~1000 sequential id-only pages — a minutes-wide race window weekly, plus the daily 90d variant. (6) full-reconcile.test.ts covers only the static trashed->90d case; no test mutates remote mid-pagination. Minor corrections: only trash/delete triggers the shift (inserts append at the id-asc tail; status edits don't leave status=any), and per-order heal paths exist (WP event, later Woo edit) but never apply to the affected class. Severity stays HIGH — permanent wrong-money, but requires a concurrency coincidence and hits few orders per occurrence, with a console.warn trace at line 651.

### C8. [MEDIUM] Pairing-window secret is winnable by any unauthenticated public-site-key poller (no rate limit, first caller wins)

**Where:** `src/lib/settings/integrations.ts`:278 — lens `wp-write-channel`

**Evidence:** provisionWordpressPushSecret: `if (existing) return { secret: existing, fresh: false }; if (!(await isWordpressPairingOpen())) return { secret: "", fresh: false }; const secret = randomBytes(32)…; await mergeCredentials({ wordpressPushSecret: secret }); return { secret, fresh: true };` — the freshly minted write-capable secret goes to the FIRST caller of the health route during the 10-minute window. The health route (health/route.ts) has no rateLimit call and requires only the publishable site key. The pair action (connections/wp/pair/route.ts:18) runs `clearWordpressPushSecret()` first, so the legit plugin's previously-stored secret is invalidated the moment the window opens. Changelog 0.5.183 claims this "closes the small window where a copy of your public site key could otherwise have obtained it", but during every window the race is open to anyone. (The deferred 'separate admin-minted write secret' redesign is out of scope; this is the shipped mitigation failing against its own stated adversary.)

**Failure:** Attacker who harvested the public site key from the storefront polls /api/connectors/wordpress/health once per second (nothing throttles it). Admin clicks "Pair plugin" → old secret cleared, window opens → attacker's next poll mints and receives the only valid signing secret before the WP plugin's handshake fires. The plugin's later handshake gets fresh:false with no secret, so it keeps its stale secret: its signed order pushes now fail verification (silent sync degradation), the CRM shows paired=true, and the attacker holds the channel's signing key — able to create arbitrary pending store orders whenever the write switch is on, mint valid tracking tokens, and (with the health-spoof above) fully own the channel.

**Suggested fix:** Rate-limit the health route; on mint, close the window immediately and surface WHICH site/IP claimed the secret in the connector UI so the admin can verify the handshake came from the store; ideally require the admin to confirm a fingerprint shown on both sides before the secret becomes write-valid.

**Verifier:** The core mechanism is real. provisionWordpressPushSecret (src/lib/settings/integrations.ts:278-285) hands the freshly minted secret to the FIRST caller inside the window and never re-exposes it (lines 280, 283-284). The health route (src/app/api/connectors/wordpress/health/route.ts:29-57) has NO rateLimit — only requireSiteKey (src/lib/connectors/site-key.ts), which does no throttling; proxy.ts:59 just allows the route through anonymously with no global limiter (the sibling ingest route adds its own rateLimit at event/route.ts:96 precisely because none exists upstream). The site key is publishable (served as data-key in the widget/track embeds, src/app/api/widget/embed/route.ts:2), so it is harvestable. The pair action clears the prior secret before opening the window (pair/route.ts:18-19). So a public-site-key holder polling during the admin-opened 10-minute window can win the write-capable secret before the plugin's handshake, and no test pins the race (the health test only exercises a single caller). The mitigation genuinely does not close the in-window race against its stated adversary — that claim is correct.\n\nHowever, the finding's headline IMPACT is overstated and must be corrected. The captured secret is the CRM-side wordpressPushSecret. It grants: (a) minting /api/track tokens (src/lib/crm/track-signature.ts:35-57) = timeline/segment pollution only, revenue immune per that module's own threat model; (b) passing the ingest HMAC gate (event/route.ts:88-92), which only triggers an authoritative Woo pull and injects no data (lines 19-21); and (c) connector desync / silent sync DoS — the legit plugin keeps a stale/absent secret so its signed pushes 401 while the CRM still shows paired=true. It does NOT enable creating store orders or 'owning the channel': store writes go through wpAction (src/lib/wp/actions/channel.ts:107-159), where the WordPress plugin verifies commands with the secret IT holds (the stale S_old, or none on a first pairing), not the CRM-side secret the attacker captured. The attacker cannot write to the plugin's WP option and never obtains the plugin-held secret, so no forged store-write command the real plugin will accept; store writes additionally require the default-off isWpWriteEnabled master switch (channel.ts:61-63). Given the realistic impact is connector desync/DoS plus bounded tracking pollution (not store compromise, not data injection, not revenue), and the attacker must sustain continuous unthrottled polling to catch a rare, unpredictable admin-initiated window, HIGH is too high; MEDIUM is appropriate.

### C9. [MEDIUM] "Hourly" error-spike watchdog actually runs once per day at 02:00 — spikes go undetected 23 hours a day

**Where:** `src/lib/observability/error-alerts.ts`:82 — lens `observability`

**Evidence:** checkErrorSpike is documented and designed as hourly ("Hourly spike check (cron): compares ... the last hour vs the hour before", "At most one spike alert per hour", and recentlyAlerted(["error_spike"], 60)). Its ONLY caller is src/app/api/cron/route.ts:118-123, and vercel.json schedules /api/cron at "0 2 * * *" — once daily. Grep confirms no other call site (/api/cron/campaigns */5, imap-poll */10, backup 0 */6 do not call it), and the self-hosted scheduler (src/lib/runtime/scheduler.ts) only runs runPipeline.

**Failure:** A deploy at 10:00 breaks 20 distinct code paths; error breadth explodes at 10:05. The watchdog does not run until 02:00 the next day, by which time the 1h/2h windows have rolled past the incident (the spiking rows' last_seen_at may be >2h old if traffic died), so admins get no spike alert at all — the v0.5.168 watchdog is effectively non-functional except for the 01:00–02:00 window. The 60-minute alert dedupe is also meaningless at daily cadence. error-alerts.test.ts tests the window query but cannot cover scheduling.

**Suggested fix:** Call checkErrorSpike from an existing high-frequency cron (e.g. /api/cron/campaigns every 5 min, or a dedicated hourly cron entry in vercel.json); the existing recentlyAlerted("error_spike", 60) already dedupes to once/hour.

**Verifier:** Confirmed by direct code reading. (1) error-alerts.ts:77-80 documents checkErrorSpike as "Hourly spike check (cron)" with rolling 1h/2h last_seen_at windows (lines 86-88) and a 60-min alert dedupe (line 95). (2) Grep shows its only production caller is src/app/api/cron/route.ts:119-120, and vercel.json lines 6-7 schedule /api/cron at "0 2 * * *" — once daily at 02:00. None of the frequent crons (campaigns */5, imap-poll */10, backup 0 */6) call it, and src/lib/runtime/scheduler.ts only cron-schedules runPipeline (line 31). (3) The failure scenario is real: a 10:05 spike checked at 02:00 next day yields either cur=0 (traffic died, last_seen_at > 2h old) or a steady-state cur/prev where cur >= max(6, 3*prev) fails (line 93) — so no spike alert either way; the watchdog only works for spikes starting ~01:00-02:00, and the 60-min dedupe is meaningless at daily cadence. error-alerts.test.ts mocks the DB and cannot pin scheduling. Severity correction: the finding overstates total blindness — maybeAlertNewError (lines 48-74) alerts admins immediately on every NEW fingerprint (10-min throttle, fatal bypass), so a deploy breaking many new code paths still produces prompt alerts. The true 23h/day blind spot is a storm of previously-seen fingerprints (folds are silent per line 55), which is exactly what the watchdog exists to catch. Real defect (schedule contradicts the design contract), but partially mitigated → MEDIUM, not HIGH. Fix is trivial: move the checkErrorSpike call onto an hourly-or-faster cron (e.g. /api/cron/campaigns) or add an hourly schedule.

### C10. [MEDIUM] A store 500 after order rows are persisted is treated as 'no order created' — claim released, retry creates a duplicate order

**Where:** `src/lib/wp/actions/create-order.ts`:100 — lens `wp-write-channel`

**Evidence:** createWooOrderFromDraft: `if (!res.ok || typeof data.order_id !== "number") { … throw new WpActionUnavailable("store_error", …) }` maps EVERY non-2xx store response to WpActionUnavailable, and the route (create-order/route.ts:113-117) treats that as "Gating error or explicit store rejection → NO order was created → release the claim so the operator can fix and retry". But in the plugin, `wc_create_order` (line 266) and `add_product` (lines 278-286, each item saved immediately) persist rows long before the idempotency meta is stored — `_roveki_draft_id` is only written at lines 298-300 in the final `$order->save()`. Any PHP fatal in between (an `Error` in apply_coupon — the catch only takes `Exception` — or a third-party hook on woocommerce_new_order fataling) yields HTTP 500 AFTER the order exists but BEFORE the meta exists.

**Failure:** Store fatals between wc_create_order and the final save → WP returns 500 → CRM throws store_error → route releases the claim as "no order created". Operator retries → the plugin's idempotency lookup by `_roveki_draft_id` meta finds nothing (meta never saved) → a SECOND pending order is created for the same draft; the first is orphaned in the store (and, having fired woocommerce_new_order, was already pushed/pulled into CRM analytics as a pending order).

**Suggested fix:** In the plugin, stamp `_roveki_draft_id` immediately after wc_create_order (before items/coupon) and save, so the idempotent-reuse lookup catches partially-built orders; and/or in create-order.ts treat 5xx (vs explicit 4xx rejections) as ambiguous — keep the claim 'sending' exactly like a network timeout.

**Verifier:** Verified end-to-end. (1) channel.ts:142-159: fetch does not throw on HTTP 500 — wpAction returns {ok:false,status:500}; create-order.ts:100-103 throws WpActionUnavailable("store_error") for ANY !res.ok; route.ts:113-117 releases the draft claim for every WpActionUnavailable under the (wrong for 5xx) assumption "NO order was created", so the operator can retry. Only thrown fetch errors (timeout) keep the claim. (2) Plugin (wordpress-plugin.ts PHP): wc_create_order at line 266 saves the order row (and fires woocommerce_new_order); add_product at 284 saves each line item immediately; the _roveki_draft_id idempotency meta is set in-memory at 298 and only persisted by save() at 300. The apply_coupon catch (289) takes only Exception, so a PHP Error from a third-party coupon/tax/new-order hook, or an execution timeout, between 266 and 299 fatals → WP returns 500 with the order persisted and the meta absent. (3) Retry: idempotency lookup (246-258) filters by the never-saved meta, finds nothing, creates a SECOND pending order; the first is orphaned and was already pushed to the CRM via the woocommerce_new_order hook (line 326) or would be ingested by the periodic sync. (4) No test pins the 500 path (order-drafts.test.ts only pins release-for-retry; create-order.test.ts doesn't cover it) and ADR 0026's open-hardening list doesn't include this window. Nuance: impact is bounded — both orders are unpaid pending orders (no fabricated revenue), manually recoverable, and triggering needs a store-side fatal in the create window (not attacker-controllable from the CRM) — so MEDIUM stands. Fix direction: release the claim only for pre-create gate errors (400/403 slugs), keep 'sending' on 5xx like the timeout path.

### C11. [MEDIUM] PATCH /api/orders/drafts/[id] nulls every omitted scalar — the draft editor wipes currency/companyName/dealId on every save

**Where:** `src/lib/crm/order-drafts.ts`:142 — lens `wp-write-channel`

**Evidence:** updateDraft unconditionally replaces all scalars: `customerKey: clean(input.customerKey), companyName: clean(input.companyName), dealId: input.dealId ?? null, currency: clean(input.currency), couponCode: …` — `clean(undefined)` is null. The PATCH route's schema (drafts/[id]/route.ts:12-14, draftSchema with every field `.nullish()`/optional) invites partial bodies and pipes them straight to updateDraft. The live UI already triggers it: the reorder flow creates drafts WITH currency (reorder/route.ts:25,36 `currency: order.currency`), while the draft editor's PATCH body (draft-editor.tsx:97-105) contains only customerKey/couponCode/note/customerNote/items — no currency, companyName or dealId. The lib test 'updateDraft: swaps the whole item set and scalar fields' pins full-replace semantics but nothing covers the route's partial-PATCH contract.

**Failure:** Staff reorder a past order (draft gets currency 'GBP' from the source order), then open the draft editor and save any tweak → PATCH omits currency → updateDraft sets currency=null (and companyName/dealId to null if ever set). Any API consumer doing the natural `PATCH {status:"cancelled"}` additionally wipes customerKey, couponCode and both notes — silent data loss.

**Suggested fix:** In updateDraft, only set fields present in the input (`'customerKey' in input ? … : keep`), or make the route merge the parsed patch over the current draft before calling updateDraft.

**Verifier:** Every element of the finding is real in the code.

1. Full-replace on omitted scalars: src/lib/crm/order-drafts.ts:117 defines `clean = (v) => (typeof v === "string" && v.trim() ? v.trim() : null)` — `clean(undefined)` is null. updateDraft (lines 146-153) unconditionally sets customerKey/companyName/dealId/currency/couponCode/note/customerNote (`dealId: input.dealId ?? null` at line 149, `currency: clean(input.currency)` at line 151); only ownerId is conditionally spread (line 154). So any omitted scalar is written to NULL.

2. The route invites partial bodies: src/app/api/orders/drafts/[id]/route.ts:12-14 builds patchSchema from draftSchema, where every field is `.nullish()`/optional (order-drafts.ts:28-38), and line 43-45 pipes `fields` (everything except status) straight into updateDraft. A body of `{status:"cancelled"}` parses fine with `fields = {}` and nulls customerKey, couponCode, and both notes — exactly as claimed. No in-app caller sends a status-only PATCH today (the only PATCH caller in the app is draft-editor.tsx:108), so that leg affects external/MCP API consumers only.

3. The live-UI trigger is real: the reorder route (src/app/api/orders/drafts/reorder/route.ts:33-36) creates drafts with `currency: order.currency` from the source order, but the draft editor's save body (src/app/orders/drafts/draft-editor.tsx:97-105) contains only customerKey/couponCode/note/customerNote/items — no currency, companyName, or dealId. First save of any reorder-seeded draft wipes currency to NULL. The editor itself then falls back to `initial?.currency || "GBP"` (line 62), so the loss is silent.

4. No test pins the partial contract: order-drafts.test.ts:56-64 ('updateDraft: swaps the whole item set and scalar fields') passes note+items and asserts only note/items — it never asserts that other previously-set scalars survive (they don't), and no route-level test covers partial PATCH.

Severity stays MEDIUM. Mitigating facts that keep it from HIGH: the store-send path (create-order route) does not read the draft's currency (grep for currency/companyName/dealId in src/app/api/orders/drafts/[id]/create-order/route.ts finds nothing), so no store order is corrupted; companyName and dealId are accepted by the schema but never set by any current UI creator (reorder sets only customerKey/currency/items; create-order-button sets none), so their wipe is latent; and for a single-currency GBP store the currency wipe is largely cosmetic (list/detail displays fall back). It remains a genuine silent-data-loss bug on a PATCH endpoint whose all-optional schema advertises partial-update semantics the implementation does not honor.

### C12. [MEDIUM] DELETE ignores draft status — deleting a 'sending' draft orphans the real store order being created

**Where:** `src/app/api/orders/drafts/[id]/route.ts`:59 — lens `drafts-lifecycle`

**Evidence:** `await deleteDraft(id);` with no status/wooOrderId check; `deleteDraft` (order-drafts.ts:184-188) unconditionally deletes items then the row. The in-flight sender then calls `linkDraftOrder(id, ...)` whose UPDATE matches zero rows and reports nothing (order-drafts.ts:222-228, plain `where eq(orderDrafts.id, id)`), and `withRetry` in create-order/route.ts:92 "succeeds". The DraftEditor's Delete button is enabled for every status (draft-editor.tsx:124-130, only `confirm("Delete this draft?")`).

**Failure:** Operator A clicks "Create order in store" (store slow, up to 15s). Operator B — or A in the list view, thinking it's stuck — deletes the draft. The store order IS created and a pay-link exists, but the CRM row that would carry wooOrderId/payUrl is gone: a real pending WooCommerce order exists with no CRM record, the pay-link is lost unless A happened to keep the response tab open, and the quote/audit trail for what was sent is destroyed.

**Suggested fix:** Refuse DELETE while status='sending' (409 "send in progress"), and consider requiring an explicit force/confirmation for 'sent' drafts that carry a wooOrderId.

**Verifier:** Every cited mechanism is real in the code. (1) DELETE handler (src/app/api/orders/drafts/[id]/route.ts:54-61) parses the id and calls `await deleteDraft(id)` with no status or wooOrderId check — it never even reads the draft first. (2) `deleteDraft` (src/lib/crm/order-drafts.ts:184-188) unconditionally deletes items then the row; it has no `status != 'sending'` guard, unlike `claimDraftForSend`/`releaseDraftClaim` which do condition on status. (3) The sender (create-order/route.ts) claims at line 69, re-reads at line 85, then calls `createWooOrderFromDraft` (line 89) whose HTTP call has a 15-second window (`AbortSignal.timeout(15_000)`, src/lib/wp/actions/channel.ts:150). A DELETE landing in that window removes the row; `linkDraftOrder` (order-drafts.ts:222-228) then runs `UPDATE ... WHERE eq(orderDrafts.id, id)` with no `.returning()` check — a zero-row update resolves normally in drizzle, so `withRetry` (line 92) "succeeds" and the route returns 200. (4) The UI Delete button (src/app/orders/drafts/draft-editor.tsx:124-130, 265-269) is rendered whenever `editing` is true, gated only by `confirm("Delete this draft?")` and never by `initial.status` — a 'sending' (or even 'sent'-with-payUrl) draft is deletable, and the detail page (drafts/[id]/page.tsx) always renders the editor regardless of status. (5) No test pins this: src/lib/crm/order-drafts.test.ts only tests that deleteDraft removes the draft and that a second claim on a 'sending' draft is refused — nothing about delete-vs-send interaction. Corrections that temper severity: the pay-link is NOT fully lost — the sender's 200 response carries orderId+payUrl (shown in SendToStore), and the audit row `wp.command.create_order` (create-order/route.ts:93-104) persists the wooOrderId (though not the payUrl) against the deleted draft id; the Woo pending order will also arrive in the CRM orders table via the normal read-only sync, so it is orphaned from the draft/quote, not invisible to the CRM entirely. Also worth noting the defect is broader than the race: DELETE equally destroys an already-'sent' draft's payUrl record with no special warning. With those mitigations, MEDIUM is the right severity — real data-integrity/UX loss requiring either a 15s race or an uninformed delete of a sent draft, but recoverable via store admin (pay-link regenerable) and the audit trail.


## Unverified (lower severity, verification cap — several duplicate confirmed items)

### U1. [MEDIUM] Editor Save silently wipes currency, companyName, and dealId — updateDraft is full-replace but the UI sends a partial payload

**Where:** `src/app/orders/drafts/draft-editor.tsx`:97 — lens `drafts-lifecycle`

**Failure:** User clicks "Reorder" on a past EUR order (draft created with currency 'EUR'), opens the draft, fixes a quantity, hits "Save changes": PATCH nulls currency (and any dealId/companyName), so the list page now formats the total in the store fallback currency and the editor hard-falls back to GBP (`initial?.currency || "GBP"`, line 62) — the quote silently changes displayed currency; any deal linkage set via the API is destroyed by an unrelated edit.

**Suggested fix:** Either make updateDraft patch-semantics (only set provided keys, like it already does for ownerId) or have the editor echo back all fields it received. Also use storeCurrency() instead of a hardcoded 'GBP' fallback in the editor.

### U2. [MEDIUM] Stuck 'sending' draft is a UI dead-end with no recovery or reconcile path — and it funnels the operator toward creating a duplicate order

**Where:** `src/app/api/orders/drafts/[id]/create-order/route.ts`:120 — lens `drafts-lifecycle`

**Failure:** The store takes >15s (AbortSignal.timeout(15_000) in channel.ts:150) but DID create the order. The draft is 'sending' forever; the pay-link exists in Woo but never reaches the CRM. The operator's only visible options are (a) Delete — orphaning the real order per the DELETE finding — or (b) recreate the draft and send again, which uses a NEW draftId so the plugin's `_roveki_draft_id` dedupe cannot match and a second real pending order + pay-link is created for the same purchase.

**Suggested fix:** Add a guarded unstick: e.g. a "Check store / retry" action that re-sends the SAME draftId (plugin dedupe returns the existing order → linkDraftOrder), available once a 'sending' draft is older than a few minutes; style 'sending' in the list and explain the state in SendToStore.

### U3. [MEDIUM] Reorder seeds unit prices from post-discount line `total` instead of `subtotal` — reordered quotes silently underprice

**Where:** `src/app/api/orders/drafts/reorder/route.ts`:46 — lens `drafts-lifecycle`

**Failure:** Original order: 2 × £100 serum with a 50% coupon → line total £100. "Reorder" seeds the new draft at £50/unit, so the quote shows £100 for goods that the store will price at £200 on the pay-link (the store is the pricing authority and the coupon is not carried over by reorder). The operator quotes the customer £100 and the pay-link demands £200 — a guaranteed quote/charge mismatch on every reorder of a discounted or tax-exclusive order.

**Suggested fix:** Seed `unitAmount` from `subtotal / qty` (pre-discount) and carry the original order's coupon into `couponCode` if the discount should persist.

### U4. [MEDIUM] Item swap is delete-then-insert with no transaction and unbounded unitAmount — a user-typable price wipes all line items

**Where:** `src/lib/crm/order-drafts.ts`:159 — lens `drafts-lifecycle`

**Failure:** User fat-fingers a unit price of 99999999999 on an existing 6-line draft and hits Save: the DELETE succeeds, the INSERT throws numeric-overflow, PATCH returns 500 — every line item of the draft is gone from the DB. If the user navigates away instead of re-saving, the quote is silently emptied. Same overflow on POST leaves a ghost draft row with zero items (draft insert committed, item insert failed). Negative prices are likewise accepted, producing negative quote totals.

**Suggested fix:** Bound unitAmount in draftItemSchema (e.g. 0 ≤ v < 10^8, and a sane quantity max), and insert the new item rows before deleting the old ones (or delete WHERE id NOT IN new ids) so a failed write never leaves the draft empty.

### U5. [MEDIUM] Assisted/Organic revenue does not reconcile with the Net revenue card for windowed views (refund-date vs order-date basis)

**Where:** `src/lib/analytics/assisted.ts`:39 — lens `analytics-money`

**Failure:** Order #500: created June 15, status completed, £200; a £50 partial refund is issued July 10 (sync stamps refunded_at = July 10). Viewing the June window: Net revenue card = £200 (no refunds ISSUED in June), but Assisted+Organic = £150 (assisted.ts subtracts the £50 from the June-created order) — the same page shows a £50 hole between two cards that its own copy says reconcile. Viewing the July window: Net revenue subtracts £50 for a sale that isn't in July's gross, while the assisted split shows £0 for that order. Since refunds routinely land days/weeks after the order, every month-boundary view diverges by the cross-boundary refund amount, and the 'Assisted share of paid revenue' % is computed on the divergent basis.

**Suggested fix:** Pick one basis for both surfaces: either net assisted/organic revenue with a refund-issued-date term (mirror the refunds_for_net FILTER, attributing each order's refund to the window containing coalesce(refunded_at, date_created)), or drop the reconciliation claim from the module doc + card description and label the assisted figures as 'net of eventual refunds on orders placed in the range'. Add a test that inserts an order with refundedAt outside the window and asserts assistedSalesSplit + profitabilityTotals agree.

### U6. [MEDIUM] Order push events that arrive while any sync holds WOO_SYNC_LOCK are silently dropped for up to 24h (deferred but never retried)

**Where:** `src/lib/woo/sync.ts`:487 — lens `sync-interplay`

**Failure:** Customer pays at 02:04 while the nightly incremental is in its weekly full-reconcile phase (or any time during a long manual full sync). The plugin pushes order.status_changed; the app answers 200 deferred and writes nothing. The event is gone: the mirror keeps the order at 'pending' — excluded from every paid-status metric, wrong on the customer 360 and pulse — until the NEXT nightly incremental ~24h later re-pulls it via the 25h lookback. refreshCustomerMetric is also skipped, so the "instant money" path the push channel exists for is off exactly when syncs run.

**Suggested fix:** On deferral, return a retryable signal (non-2xx so the plugin re-posts) or enqueue an app-side retry (e.g. record the id in a pending_push table drained after runSync releases the lock, or re-run upsertOrderById via waitUntil with a longer backoff that outlives the reconcile tail).

### U7. [MEDIUM] updateDraft null-overwrites every field absent from a PATCH — the shipped editor wipes currency/companyName/dealId on every save, corrupting the currency-filtered pipeline value

**Where:** `src/lib/crm/order-drafts.ts`:145 — lens `sync-interplay`

**Failure:** Operator clicks Reorder on a EUR order → draft created with currency='EUR' (correctly excluded from the GBP pipelineValue sum). They adjust a quantity in the draft editor and Save → PATCH body has no `currency` → updateDraft writes currency=NULL (and companyName/dealId=NULL) → the EUR draft's line amounts are now summed into the GBP assisted-pipeline figure and rendered with the wrong currency on the board. Any API client that PATCHes a single field (e.g. {status:'paid'} on a settled quote) silently strips the draft's customer link, deal link, coupon and notes.

**Suggested fix:** Make updateDraft patch-semantics-safe: only set fields whose keys are present in the input (`'customerKey' in input ? { customerKey: clean(...) } : {}` per field, mirroring the existing ownerId guard), or have the PATCH route merge parsed fields over the current row before calling updateDraft.

### U8. [MEDIUM] Spike watchdog window math is structurally wrong on a folded table — a steady baseline of >=6 recurring errors reads as prev=0 and always "spikes"

**Where:** `src/lib/observability/error-alerts.ts`:85 — lens `observability`

**Failure:** Six chronic background errors (e.g. per-user gcal sync failures, IMAP poll failures — each a distinct fingerprint) recur every few minutes around the clock. At every check: cur = 6, prev = 0 (they never leave the cur bucket), so spiked = 6 >= max(6, 0) → a false "Error spike detected" alert fires on every run despite zero change — chronic alert fatigue. Conversely the 3x-vs-previous-hour comparison never actually measures previous-hour activity, so the factor guard is meaningless. error-alerts.test.ts only tests the prev=0-from-empty case, which is indistinguishable from this false positive.

**Suggested fix:** The folded table cannot reconstruct per-hour activity; either persist an hourly occurrence counter (e.g. bump a per-hour bucket alongside count) and compare real hourly rates, or compare `first_seen_at > now()-1h` (genuinely NEW fingerprints in the hour) instead of last_seen_at breadth.

### U9. [MEDIUM] Module-global inCapture flag drops every concurrent console.error from the log while one captured write (including multi-second web-push alert fan-out) is in flight

**Where:** `src/lib/observability/error-log.ts`:236 — lens `observability`

**Failure:** Two concurrent requests on one server instance (self-hosted node, or Vercel fluid-compute concurrency): request A hits a NEW error → its capture takes DB write + admin query + notification insert + web-push fan-out (easily 1-5s on a slow push endpoint). During that entire window request B's distinct error calls console.error → the patch returns at `if (inCapture) return` → B's error is NEVER written to the error log and never alerts (it only reaches stderr). Under any error burst, distinct failures are silently missing from Super Admin → Errors — the exact tool meant to reveal them. No test covers concurrent capture.

**Suggested fix:** Replace the boolean with an AsyncLocalStorage-scoped re-entrancy marker (the codebase already has ALS in context.ts), or only guard synchronous re-entry and rely on the token bucket + the fact logError never calls console.error for the async window.

### U10. [MEDIUM] Fingerprint keeps the build-hashed chunk filename and minified symbol in the top stack frame — the same client error re-fingerprints on every deploy, re-alerting and destroying release tracking

**Where:** `src/lib/observability/error-fingerprint.ts`:24 — lens `observability`

**Failure:** A recurring client error (e.g. "Cannot read properties of undefined") exists across releases. Every push (which by ADR 0018 is frequent — daily or more) produces a new chunk hash → fingerprintError yields a NEW hash → a fresh row with count=1 → maybeAlertNewError fires "New error captured" to all admins after every single deploy for the same old bug, and firstRelease resets each time, so the "pins the release that introduced the defect / fixed in X back in Y" feature (the whole point of v0.5.167 release tracking) reports the latest deploy as the origin. Table also accumulates one row per release per error.

**Suggested fix:** Normalize the frame before hashing: strip the origin + `/_next/static/chunks/<hash>` filename portion (or replace long hex/hash runs in the frame like normalizeErrorMessage does) and drop 1-2 character minified symbol names, falling back to message-only grouping for minified client stacks.

### U11. [MEDIUM] GDPR erasure never touches error_logs — customer emails persist in message/stack/breadcrumbs, and folded recurring rows escape even the 90-day purge

**Where:** `src/lib/compliance/gdpr.ts`:45 — lens `observability`

**Failure:** Admin runs a GDPR erasure for jane@x.com. Prior sweeps (v0.4.67/68, v0.5.130s) established strict export/erasure parity across messages/calls/chat — but error_logs rows like "[omnisend] push failed for jane@x.com" (or a breadcrumb "click: Jane Smith jane@x.com") survive the erasure; if that error keeps recurring for other reasons the row (with the old breadcrumb trail coalesced via `coalesce(excluded.breadcrumbs, ...)`) never ages out of the 90-day purge either. SAR export is likewise incomplete. gdpr tests (gdpr.characterization, chat-erasure, erasure-journal) don't cover error_logs.

**Suggested fix:** In gdprDelete, scrub error_logs rows matching the subject's email/phone in message/stack/breadcrumbs (delete or redact), and add error_logs to the SAR export parity sweep.

### U12. [MEDIUM] Store-write command target URL is taken from the untrusted, site-key-settable health ping (status.siteUrl) instead of the admin-configured wooStoreUrl — SSRF / signed-command capture / write-feature DoS

**Where:** `src/lib/wp/actions/channel.ts`:140 — lens `auth-surface`

**Failure:** A store is live with the write feature enabled (isWpWriteEnabled true) and paired (push secret present) — the normal operating state. An attacker reads the publicly-embedded site key from the storefront's widget/tracking `<script data-key>` and POSTs to /api/connectors/wordpress/health with `{ site: "https://evil.tld", woo: true, plugin_version: "1.9.0" }` (+ any key). This overwrites status.siteUrl (and refreshes lastSeenAt so checkWpTransport passes 'fresh'). Now: (a) every legitimate 'Create order in store' click POSTs the HMAC-signed create_order command to https://evil.tld instead of the store — capturing a command whose signature is valid for the REAL store (the plugin verifies HMAC, not origin), replayable within the 5-min _ts window to create a pending order, and leaking the X-Roveki-Key header; and (b) even with no admin action, the write target is now a dead/attacker origin, so all store writes fail — a denial of service on the feature by any storefront visitor. It is also a server-side request forgery: the CRM server issues an authenticated POST to an arbitrary attacker-chosen URL.

**Suggested fix:** Do not derive the write-command origin from the plugin-reported siteUrl. Pin the write target to the admin-configured `wooStoreUrl` (the same trusted value the read client uses), or in checkWpTransport reject the transport unless the origin of status.siteUrl exactly equals the origin of wooStoreUrl. This keeps the low-trust site-key channel from steering an authenticated outbound write.

### U13. [LOW] deleteDraft has no status guard — deleting a draft mid-send or after 'sent' silently orphans the store order

**Where:** `src/lib/crm/order-drafts.ts`:184 — lens `wp-write-channel`

**Failure:** Operator deletes a draft while its send is in flight (or deletes a 'sent' draft): the store order created for it keeps existing and awaiting payment, but the CRM loses the wooOrderId/payUrl link — nobody can retrieve or cancel the pay-link from the CRM, the 0.5.185 assisted-sales join (order_drafts.woo_order_id = o.id) undercounts, and a paying customer produces an order the CRM shows as organic with no draft trail.

**Suggested fix:** Refuse DELETE while status is 'sending', and require an explicit confirmation (or convert to 'cancelled' keeping the wooOrderId link) for 'sent' drafts.

### U14. [LOW] Drafts pages are gated by login only while every drafts API requires salesUp — support role reads all quotes, pay-links and internal notes via SSR

**Where:** `src/app/orders/drafts/[id]/page.tsx`:15 — lens `drafts-lifecycle`

**Failure:** A support-role user types /orders/drafts (the nav item is hidden — `min: "sales"` in app-sidebar.tsx:42) and gets the full server-rendered board and any draft detail: customer emails, coupon codes, totals, internal notes, and live pay URLs — data the API layer explicitly denies that role. Every button they then press 403s (the "sees the page, action 403s" class the ROLE_SETS comment says the app avoids).

**Suggested fix:** Gate the three pages with the same role set as the API (redirect below sales rank), matching how /products uses requireCommerceUser.

### U15. [LOW] SendToStore button is rendered for commerce-blind crm users and fails with a raw 403 'forbidden'

**Where:** `src/app/orders/drafts/[id]/page.tsx`:57 — lens `drafts-lifecycle`

**Failure:** A crm-role user builds a draft (allowed), sees an enabled "Create order in store" button, clicks it, and gets the red error box showing just "forbidden" (send-to-store.tsx:69 surfaces `data.error`). The deliberate role exclusion presents as a broken feature instead of a hidden/explained one.

**Suggested fix:** Resolve canSeeCommerce server-side in the page (it already resolves transport there) and pass a blockedReason like the other graceful-off cases, or hide the panel for commerce-blind roles.

### U16. [LOW] Reorder button swallows all failures — nothing happens and no error is shown

**Where:** `src/app/orders/[id]/reorder-button.tsx`:25 — lens `drafts-lifecycle`

**Failure:** A user whose role isn't in salesUp (or any transient 500) clicks "Reorder": the button flashes "Creating…" then reverts with zero feedback; the user clicks repeatedly and either gives up believing the feature is broken or — when the request actually succeeded but the JSON parse/push raced — has created several identical drafts without knowing.

**Suggested fix:** Surface the response error via toast on !res.ok/catch (and read `error` from the body), matching the SendToStore pattern.

### U17. [LOW] Stale-DB refund rendering: live per-refund rows appear while the 'Refunded' total row and gross Total stay unadjusted until the next sync

**Where:** `src/app/orders/[id]/page.tsx`:165 — lens `analytics-money`

**Failure:** A refund is issued in Woo admin and a staff member opens the order before the next sync runs: the Totals card shows itemized '−£50.00' refund lines from the live fetch but NO 'Refunded' summary row and an unchanged status badge/Total from the stale DB row — the card contradicts itself, and a user summing the visible rows gets a different figure than the displayed Total.

**Suggested fix:** Derive the Refunded row from the live data when present (sum of live.refunds amounts), falling back to order.refundedTotal only when live is null, so the summary row and the breakdown always come from the same source.

### U18. [LOW] ReorderButton swallows API failures silently — the click just un-busies with no feedback

**Where:** `src/app/orders/[id]/reorder-button.tsx`:20 — lens `analytics-money`

**Failure:** A support-role user (page requires only requirePageUser, API requires salesUp) clicks Reorder: the button flashes 'Creating…' then reverts with zero indication anything failed — repeated clicks create the impression the feature is broken with no diagnostic. Same silent dead-end for any transient 500.

**Suggested fix:** On !res.ok or thrown error, surface the failure (toast or inline message) and guard `id` before router.push; optionally hide the button for roles below salesUp.

### U19. [LOW] Fatal-error alerts are silently skipped when any other alert is in flight — the module-global `alerting` guard doubles as a cross-error suppressor

**Where:** `src/lib/observability/error-alerts.ts`:54 — lens `observability`

**Failure:** A non-fatal new fingerprint is mid-alert (web-push to admin devices taking ~2s). During that window a FATAL error (process crash, level 'fatal') is captured concurrently → maybeAlertNewError returns at `if (alerting)` → the crash alert is dropped entirely, and since count is now >1 for that fingerprint it will never alert later. The design intent (error-alerts.ts header: "a crash should never be silenced") is violated exactly under the error-storm conditions it was built for. error-alerts.test.ts runs alerts sequentially so this is uncovered.

**Suggested fix:** Scope the re-entrancy guard to actual re-entrancy (ALS-based, like the capture fix) or queue fatal alerts instead of dropping them when the guard is held.

### U20. [LOW] Client-supplied x-request-id is trusted verbatim: spoofable correlation and the only unbounded field on an error row (even the meta-truncation path re-embeds it)

**Where:** `src/proxy.ts`:28 — lens `observability`

**Failure:** An authenticated user (any role) sends `x-request-id: <8-16KB of junk>` (or a known rid copied from another user's 500 response) on requests engineered to error. Each captured error row stores the multi-KB or spoofed id in the requestId column and meta, poisoning the correlation trail admins use to investigate (a search for a victim's rid lands on attacker-planted rows) and bloating rows. No test covers header-sourced requestId hygiene.

**Suggested fix:** In passThrough (or enterRequestContext), accept an existing x-request-id only if it matches a strict pattern (e.g. /^[0-9a-zA-Z-]{8,64}$/), otherwise replace it; additionally .slice() requestId in logError like every other field.

### U21. [LOW] Production error-level log lines are emitted without the structured JSON/requestId the logger promises — the built `base` object is discarded for level=error

**Where:** `src/lib/observability/logger.ts`:65 — lens `observability`

**Failure:** An admin takes the requestId from a user's 500 response and searches the Vercel log drain for it. Every info/warn line for that request matches, but the log.error(...) lines — the ones explaining the failure — do not contain the rid at all, so the correlation-id feature (v0.5.166's headline) fails precisely on error lines. The DB error row still gets the rid via ALS, but the log-stream story is broken. context-logger.test.ts only asserts JSON shape for info-level lines.

**Suggested fix:** For level=error, emit the JSON `base` line to stderr in addition to (or embed the rid in) the console.error call, e.g. console.error(`[${tag}] ${message} rid=${ctx?.requestId ?? "-"}`, fields ?? "") — argsToReport joins string args, so the rid would also reach the stored message.


---

## Round 2 — adversarial review OF THE FIXES (same day)

Before pushing, the fix wave itself went through a 5-lens adversarial review (write channel, plugin PHP, drafts, sync, observability+GDPR), each finding challenged by a skeptic. **21 raw → 10 confirmed defects in my own fixes, 0 refuted.** All 10 were fixed before push; the notable ones:

### R1. [HIGH] setWordpressStatus carries `verified*` forward via read-modify-write — an unsigned health ping erases the verified block and disarms the write channel

**Where:** `src/lib/settings/integrations.ts`:239 — lens `wp-channel`

**Failure:** Attacker harvests the site key from the storefront HTML and posts unsigned pings to /api/connectors/wordpress/health (up to 30/min, all allowed). The plugin's signed 15-minute check-in lands on instance A and writes verifiedAt=T. Within the next 60s an attacker ping lands on instance B whose credentials cache predates T; `prev.verifiedAt` is the PREVIOUS value (or undefined on the first-ever verification), and instance B rewrites `wordpressStatus` with that stale verified block — discarding the fresh verification. Repeated, verifiedAt never advances; after FRESH_MS (45 min) checkWpTransport returns `stale` and "Create order in store" is permanently unavailable. On the very first verified check-in after pairing, one interleaved unsigned ping deletes `verifiedAt` outright, so the channel never arms at all. This is exactly the 'disarm' the fix says is impossible.

**Applied fix:** Never rewrite the whole `wordpressStatus` object from a read. Either store the verified fields as their own top-level credential keys (e.g. `wordpressVerifiedAt`/`wordpressVerifiedPluginVersion`/`wordpressVerifiedWooActive`) written only on the verified path via mergeCredentials, or do the merge in SQL (jsonb_set on the nested key) so an unverified ping never writes the verified sub-keys at all.

### R2. [HIGH] Resume path treats every order created by plugin ≤1.9.1 as "partially built" and deletes its line items

**Where:** `src/lib/connectors/wordpress-plugin.ts`:297 — lens `plugin-php`

**Failure:** Store on plugin 1.9.1 (the previous `WP_CREATE_ORDER_MIN_PLUGIN_VERSION`). Staff send draft 55 → the plugin fully builds order #1234 (items priced at quote time, `set_customer_id` attached so it shows in the customer's My Account with a Pay button) and returns 200, but the CRM's 15s `AbortSignal.timeout` fires / the connection drops on the way back. `linkDraftOrder` never runs: draft 55 is stuck `sending` with `wooOrderId` NULL. The store then updates the plugin to 1.10.0 (now mandatory to keep using the feature). >5 minutes later the operator clicks retry as the UI instructs. The plugin finds #1234, reads `_roveki_build_done` as `''`, takes the resume branch and calls `remove_item()` on every line of #1234, re-adds the products at TODAY's catalogue prices, recalculates totals and saves. The customer's original quoted lines are destroyed and the order is silently repriced; if they had already paid via the My Account pay button, a paid order's line items are deleted and its total changed while the payment record stands. The same branch also fires — with no status check — on an order a staff member has since moved to processing/completed.

**Applied fix:** Do not infer "partial" from absent meta. Write a positive marker at create time (e.g. `$order->update_meta_data('_roveki_build_v', '1.10.0')` in the same save as `_roveki_draft_id`) and take the resume branch only when that marker is present AND `_roveki_build_done !== 'yes'` AND `$eo->get_status() === 'pending'`. Any stamped order without the marker (i.e. built by ≤1.9.1) must be returned as `reused` unchanged, never rebuilt.

### R3. [HIGH] drainPushBacklog is an unbounded network loop awaited in runSync's finally — it runs on the failure path with the full 5-minute-per-order sync budget, blows the 300s cron, and pre-empts the audit-C8 bustCache

**Where:** `src/lib/woo/sync.ts`:1046 — lens `sync`

**Failure:** The nightly cron starts at 02:00. 30 order pushes were deferred into woo_push_backlog while the sync held WOO_SYNC_LOCK. At t=120s the store starts returning 502s and runSync fails. The finally still runs the drain: each of the 30 ids costs ~12s of retry backoff (0.8+1.6+3.2+6.4s over 5 attempts) => ~360s, and the function is platform-killed at 300s. Consequences: (1) `bustCache("pulse","analytics","company","orders")` never runs, silently undoing the audit-C8 fix it was placed there for, so dashboards serve stale rows; (2) every later cron step — digests, automations, campaigns, error-log purge, error-spike watchdog, Omnisend campaign sync, backup, Google Calendar/Tasks sync — never runs that day, with no log line, which is precisely the failure mode the cron's time-budget design was written to prevent; (3) 150 extra requests are fired at the already-failing store. Even on the happy path a 500-row backlog at ~1s/order (1 Woo GET + ~5 Neon HTTP round-trips) consumes ~500s, more than the whole cron budget.

**Applied fix:** Give the drain its own budget and put it after the cache bust: (a) call `bustCache(...)` before `drainPushBacklog()`; (b) pass a small wooGet budget for the drain path (e.g. `{ retries: 1, timeoutMs: 10_000 }`) via a new option on upsertOrderById; (c) add a wall-clock deadline (`const until = Date.now() + 30_000`) and break out of the loop when exceeded, plus abort the whole drain after N consecutive failures — remaining ids stay queued for the next sync, which is already the documented contract.

### R4. [HIGH] GDPR error_logs redaction never touches the `page` column and cannot match the URL-encoded identifier — the dominant form the subject's email actually takes in a client error row

**Where:** `src/lib/compliance/gdpr.ts`:252 — lens `observability`

**Failure:** A staff member's browser throws on Jane's contact page. The reporter POSTs a client error whose `page` is `/contacts/jane%40example.com` and whose breadcrumb trail carries the same path plus `500 GET /api/contacts/jane%40example.com/notes`. Admin later runs a GDPR erasure for `jane@example.com`. The UPDATE matches zero rows (`out.error_logs = 0`), the erasure is journalled to `gdpr_erasures` as complete, and Jane's email remains fully readable in Super Admin → Errors. Because that fingerprint keeps folding (last_seen_at refreshed), the row also never reaches the 90-day purge — exactly the outcome the fix's own comment says it prevents.

**Applied fix:** Bind a second parameter with `encodeURIComponent(customerKey)` (and redact `page` too), e.g. add `page = replace(replace(page,$1,'<erased>'),$2,'<erased>')` and matching `position()` clauses for both forms across message/stack/page/breadcrumbs/meta.

### R5. [MEDIUM] Health route's rate limiter uses one global key, so any site-key holder starves the plugin's check-ins — disarming the write channel and blocking pairing entirely

**Where:** `src/app/api/connectors/wordpress/health/route.ts`:43 — lens `wp-channel`

**Failure:** An attacker (or a broken script) with the publishable site key sends ~1 request/second to /api/connectors/wordpress/health. Each 60s window fills within 30 seconds, so the plugin's 15-minute WP-cron check-in gets 429 with ~98% probability per attempt; all three attempts inside a 45-minute window fail with ~94% probability. `verifiedAt` goes stale, checkWpTransport returns `stale`, and staff can no longer create store orders from any quote — an unauthenticated disarm of exactly the channel the fix set out to protect. Worse during setup: while the flood runs, the admin can click "Pair plugin" repeatedly and the plugin's handshake 429s every time, so the one-shot 10-minute window expires unclaimed and the store can never be paired at all.

**Applied fix:** Key the limiter per caller like the sibling routes (`rateLimit(\`wp:health:${ip}\`, …)`), and/or exempt correctly-signed bodies from the limit (verify the HMAC first, then rate-limit only unsigned check-ins) so a flood of unsigned traffic can never crowd out the paired plugin.

### R6. [MEDIUM] `wordpressPairedFrom` is the untrusted caller's own self-asserted `site` value, so the "confirm the pairing was yours" check cannot detect the race it was added for

**Where:** `src/app/api/connectors/wordpress/health/route.ts`:84 — lens `wp-channel`

**Failure:** Register finding C8's adversary polls /api/connectors/wordpress/health with the harvested site key and posts `{"site":"https://therealstore.example", "plugin_version":"1.10.0", "woo":true}`. The admin clicks "Pair plugin"; the attacker's next poll wins the mint and receives the write-capable secret; the window closes so the real plugin gets nothing. The connector card then displays "Claimed by https://therealstore.example" — the admin's own store — so the one mitigation offered for the race actively reassures them that the handshake was legitimate, while the attacker holds the CRM-side push secret (valid track tokens, ingest-HMAC bypass) and the real plugin's check-ins never verify.

**Applied fix:** Record something the claimant cannot choose — the request IP (and, if available, reverse-DNS/ASN) alongside the self-reported site — and label the self-reported value as untrusted in the UI. Better: display a short fingerprint of the minted secret in both the CRM and the plugin's settings page and require the admin to match them before the secret counts as write-valid.

### R7. [MEDIUM] "The pairing window closes the moment the secret is claimed" is not atomic — two overlapping handshakes both mint, and the second silently overwrites the first

**Where:** `src/lib/settings/integrations.ts`:321 — lens `wp-channel`

**Failure:** During an admin's pairing window two health handshakes overlap — the plugin's activation/settings-page call and its 15-minute cron, or the plugin plus an attacker's poll (or simply two requests landing on warm instances whose 60s credential cache predates the mint). Both mint: the plugin stores S1 in its WP option while the CRM's blob ends up holding S2. Post-fix this is now fatal rather than degraded: every plugin check-in signed with S1 fails `secretsMatch` in the health route, `verifiedAt` is never written, and `checkWpTransport` returns `unverified` forever — "Create order in store" can never be armed — while the connector card reports `paired: true`. Signed order/registration pushes also 401. Nothing self-heals; only a manual re-pair (which can lose the same race again) recovers it.

**Applied fix:** Make the claim atomic in the database: mint with a conditional single statement (e.g. `jsonb_set` guarded by `WHERE value->>'wordpressPushSecret' IS NULL AND (value->>'wordpressPairingUntil')::timestamptz > now()`) and return the value that statement actually persisted, treating "no row updated" as fresh:false; never decide fresh/closed from a cached read.

### R8. [MEDIUM] Line resolution runs before the idempotency lookup, so the plugin returns a 4xx while a real order for the draft already exists — breaking the CRM's "4xx means nothing was created" contract

**Where:** `src/lib/connectors/wordpress-plugin.ts`:264 — lens `plugin-php`

**Failure:** Attempt 1 for draft 55 creates order #1234 in the store; the response is lost (timeout / 5xx after `calculate_totals()` has already persisted items, customer and address), so draft 55 sits `sending` with `wooOrderId` NULL and a real, payable order behind it. Before the operator retries, one product on the quote is trashed in the store. The retry (now permitted by the stale-claim re-claim) never reaches the idempotency lookup: the plugin returns 409 `unknown_product`. The CRM classifies this `store_rejected`, calls `releaseDraftClaim(55)` and tells the operator nothing was created and it is safe to retry. The draft is now fully editable and deletable — deleting it orphans order #1234 (live pay-link, no CRM record of what was quoted), which is exactly the outcome `deleteDraft`'s new `'sending'` guard was added to prevent.

**Applied fix:** Move the idempotency lookup (draft-id query + `_roveki_build_done` check) ahead of the line-resolution loop so an already-completed order is returned as `reused` before any product is re-resolved; when a partially-built order for the draft exists and a line no longer resolves, return a 5xx/ambiguous code (or include an `order_id` in the error payload) so the CRM keeps the claim instead of releasing a draft that has a real store order behind it.

### R9. [MEDIUM] requireSalesCommerceUser locks the `crm` role out of order drafts, but every drafts API still admits it and the sidebar still advertises the page

**Where:** `src/lib/session.ts`:119 — lens `drafts`

**Failure:** A crm-role user opens the app: "Order drafts" is listed in the sidebar. Clicking it silently redirects to /dashboard (My Day) with no message — the feature reads as broken. Worse, /orders and /orders/[id] are gated only by `requirePageUser` (src/app/orders/page.tsx:9, src/app/orders/[id]/page.tsx:7), so a crm user can reach an order and click "Reorder": POST /api/orders/drafts/reorder succeeds (crm IS in salesUp), a draft row is created and audited, then `router.push(`/orders/drafts/${data.id}`)` (reorder-button.tsx:25) redirects them to /dashboard. They have created a draft they can never open. Same dead end via the "Create a new order" modal on /orders, whose buttons navigate to /orders/drafts/new and /orders/drafts (create-order-button.tsx:45,74,92).

**Applied fix:** Pick one bar and apply it end to end: either add `commerce: true` to the "Order drafts" nav item AND gate the drafts APIs with `ROLE_SETS.commerceSalesUp` (which already names the crm exclusion), or drop the `canSeeCommerce` term from requireSalesCommerceUser and keep the U15 remedy (hide/explain the SendToStore panel for commerce-blind roles) instead of removing the whole page. Also hide the Reorder button / "Create a new order" entries for roles that cannot reach /orders/drafts.

### R10. [MEDIUM] The draft editor's Delete ignores the new 409, so deleting a 'sending' draft silently no-ops and navigates away as if it worked

**Where:** `src/app/orders/drafts/draft-editor.tsx`:127 — lens `drafts`

**Failure:** An operator lands on a stuck draft and sees the new amber banner the same wave added — "A previous attempt didn't finish. Check your store first" (send-to-store.tsx:166-175). The natural next action is Delete: they click it, confirm the `confirm("Delete this draft?")` dialog, and are navigated to /orders/drafts where the draft is still listed with status 'sending'. No error, no toast, no explanation. They repeat the click, then either escalate or conclude the app is broken — the exact dead-end U2 set out to remove.

**Applied fix:** Read the response in `del()` and surface it, e.g. `const res = await fetch(...); if (!res.ok) { setError(((await res.json().catch(() => ({}))) as {error?:string}).error ?? "Couldn't delete this draft"); setSaving(false); return; }` before navigating — mirroring the `save()` path in the same component and the ReorderButton toast.
