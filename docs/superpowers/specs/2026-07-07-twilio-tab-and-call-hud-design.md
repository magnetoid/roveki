# Twilio settings tab + live Call HUD (Phase 1) — design

**Date:** 2026-07-07
**Status:** proposed — awaiting owner review
**Author:** Marko + Claude

## Problem / request

When placing a call, the operator wants a **live active-call popup** (bottom-right) showing the client, a recording indicator, a timer, and a **Hang up** button. The finished call should appear in the inbox as **just a compact link** to the conversation — not the full transcript inlined. And Twilio should get a **dedicated settings tab** exposing more options, with a switch to choose the **call mode**.

Decisions already made (owner, 2026-07-07):
- Support **both** call modes — **Bridge** (ring my phone, today's model) and **Browser softphone** (talk in-browser) — selectable via a **settings toggle**.
- **Phase it:** ship the Twilio tab + Bridge Call-HUD + hang up + compact inbox link + webhook hardening + a test-call button **now**; the browser softphone is **Phase 2** (needs one-time Twilio-side setup: TwiML App + API Key/Secret).
- Include all four option groups: **Voice & recording**, **AI & transcription**, **Test & numbers**, **Security & access**.

## What already exists (do not rebuild)

The Calls plugin (`src/lib/crm/calls.ts`, `src/lib/twilio/voice.ts`) is an **operator-first PSTN bridge**: Twilio rings the operator's phone, then the bridge TwiML `<Dial record="record-from-answer-dual">`s the client. Already working end-to-end: dual-channel **recording**, **transcription** (Twilio Voice Intelligence), **AI insights** (summary/action-items/follow-up), **mirror into `messages` (`channel='call'`)**, and a webhook-miss transcript poller. There is **no** `@twilio/voice-sdk`, **no** live popup, and **no** hang-up capability today. Config + credentials live in the settings credentials blob (`src/lib/settings.ts`) and today's Twilio config is a card in `/settings/connectors`.

## Architecture note that shapes the popup

In **Bridge** mode the audio is on the operator's **physical phone** — the browser is never in the audio path. So the Bridge Call-HUD is a **control panel**: it shows live status/timer/recording and can **hang up** (a Twilio REST end-call on the parent Call SID), but it cannot do in-browser mute/keypad/audio. Those require **Phase 2**'s WebRTC softphone.

---

## Phase 1 — scope

### 1. Data model (settings credentials blob + one user column)

Add to `CredentialsBlob` / `getCredentials()` in `src/lib/settings.ts` (same blob that already holds `twilioSmsFrom`/`twilioVoiceFrom`), plus the credential-key allow-list + masking where relevant:

| Key | Type | Default | Notes |
|---|---|---|---|
| `twilioCallMode` | `"bridge" \| "softphone"` | `"bridge"` | Phase 1 only honors `bridge`; `softphone` shown but disabled ("Phase 2 — needs TwiML App"). |
| `twilioApiKeySid` | string | — | **Phase 2** softphone (field added now, unused in P1). |
| `twilioApiKeySecret` | password | — | **Phase 2** softphone. |
| `twilioTwimlAppSid` | string | — | **Phase 2** softphone. |
| `voiceRecording` | boolean | `true` | Toggles `record=...` in the bridge TwiML. |
| `voiceRecordingNotice` | string | "This call is recorded for quality and record keeping." | Editable whisper/`<Say>` text. |
| `voiceRingTimeout` | number | `25` | Operator answer timeout (currently hard-coded). |
| `voiceAmd` | boolean | `false` | Answering-machine detection → mark `no-answer` on voicemail. |
| `voiceTranscription` | boolean | `true` | Off ⇒ skip `createTranscript`. |
| `voiceAiInsights` | boolean | `true` | Off ⇒ skip `analyzeCall`. |
| `voiceAiModel` | string | — | Optional override; else the default AI model. |
| `voiceVerifySignature` | boolean | `true` | Verify Twilio's `X-Twilio-Signature` on voice webhooks. |
| `callMinRole` | role | `"support"` | Minimum role that may place calls. |

Per-user operator phone: add `operatorPhone text` to the users table (Drizzle schema + migration via `pnpm db:generate`), replacing the browser-only `localStorage` value in `new-call-dialog.tsx`. Prefill from the user record; still editable per call.

All of the above are read through `getCredentials()`; secrets (`twilioApiKeySecret`) masked like other passwords. **No new env var required** — same blob pattern.

### 2. `src/lib/twilio/voice.ts` additions

- `endCall(callSid: string): Promise<void>` — `POST https://api.twilio.com/…/Calls/{sid}.json` with `Status=completed` (Basic auth). This ends the bridge.
- `placeTestCall(toOperator: string): Promise<{callSid: string}>` — `POST Calls.json` with `To=operator`, `From=voiceFrom`, and an **inline `Twiml`** param `<Response><Say>{voiceRecordingNotice-agnostic test message}</Say></Response>` (no webhook, no recording). Proves creds + dialing.
- `listIncomingNumbers(): Promise<{phoneNumber, friendlyName, capabilities}[]>` — `GET IncomingPhoneNumbers.json` for the tab's read-only list.
- `bridgeTwiml(...)` gains options so recording/notice/timeout come from settings: honor `voiceRecording` (omit `record`/recording callback when off), use `voiceRecordingNotice`, and thread `voiceRingTimeout` into `startBridgeCall`'s `Timeout`. `startBridgeCall` also passes `MachineDetection=Enable` when `voiceAmd`.

### 3. API routes (Phase 1)

- `GET /api/calls/active` — live calls for the requesting operator (`userId = me`, status ∈ initiated/ringing/in-progress) + customer name. Lightweight; the HUD polls it (~4s). Role/plugin gated.
- `POST /api/calls/[id]/hangup` — authorize (call's operator or admin), `endCall(row.twilioCallSid)`, set status best-effort, audit `call.hangup`. Terminal callbacks still finalize as normal.
- `POST /api/calls/test` — `placeTestCall(me.operatorPhone)`; audit `call.test`. Used by the tab's **Test call** button.
- `GET /api/twilio/numbers` — `listIncomingNumbers()` for the tab. Admin-gated.
- **Save** reuses the existing admin-gated credentials endpoint (extended blob) — no new save route.
- **Test connection** reuses the existing `validateTwilio` connector test.

### 4. Bridge Call-HUD (global widget)

New `src/components/calls/call-hud.tsx` (client), mounted **once** in the app shell for authorized users when the `calls` plugin is enabled. Polls `GET /api/calls/active`; when a live call exists, renders the bottom-right popup:

```
┌─────────────────────────────┐
│ ● On call · 02:14         ✕ │
│ Jane Doe  (→ contact)        │
│ +44 7700 900123              │
│ ⦿ Recording                  │
│ [  Hang up  ] [ View convo ] │
└─────────────────────────────┘
```

- Live timer from `startedAt`; status label from `status` (Ringing… / On call). Recording badge only when `voiceRecording`.
- **Hang up** → `POST /api/calls/[id]/hangup`, optimistic "Ending…", widget clears when status goes terminal.
- **View conversation** appears once the call is mirrored → deep-links to the Calls view focused on that call.
- Scoped to the operator's **own** calls (isolation), consistent with the personal-mailbox isolation precedent.
- `new-call-dialog.tsx` dispatches a `calls:placed` event so the HUD refreshes immediately instead of waiting for the next poll.

### 5. Compact inbox link (the "just a link" requirement)

- `completeTranscript` (`calls.ts`): **stop** overwriting the mirrored `messages.body` with the full transcript (drop lines 263–268). Transcript stays on the `calls` row (still searchable in the Calls view via `listCalls`).
- `mirrorToMessages`: body stays the compact summary ("Phone call — 3m 42s").
- `message-item.tsx` (call card): render as a compact link card — **"📞 Phone call · {duration} · View conversation →"** → deep-links to the Calls view for that call.
- Calls view (`inbox/page.tsx` + `calls-panel.tsx`): accept `?call={id}` to auto-expand/scroll to that call.
- **Tradeoff (documented):** global message search no longer matches call transcripts; the Calls view search still does. Acceptable per the "clean inbox" requirement; can be re-added via the calls table later.

### 6. Webhook hardening

Add Twilio signature verification to the five `/api/webhooks/voice/*` routes, reusing `validateTwilioSignature` (`src/lib/messaging/index.ts`). When `voiceVerifySignature` is on, verify `X-Twilio-Signature` against the **full public URL** (`publicAppUrl()` + path + search, since our URLs carry `?key=&call=`) + POST params. Keep the `?key=` secret check **always** (defense in depth). Off ⇒ current behavior.

### 7. Settings tab + connectors hub

- `settings-tabs.tsx`: add `{ href: "/settings/twilio", label: "Twilio" }` to `PROJECT_ADMIN` (admin-only; not plugin-gated, since SMS/WhatsApp config lives here too — the voice sections show a "enable the Calls plugin" hint when it's off).
- New `src/app/settings/twilio/page.tsx` (admin-gated) + `TwilioSettings` client component with sections: **Credentials** (SID/token/from-numbers/messaging-service/voice caller-ID/webhook secret), **Call mode**, **Voice & recording**, **AI & transcription**, **Test & numbers** (Test connection, Test call, your numbers list), **Security & access**.
- Connectors hub: the Twilio card links to `/settings/twilio` ("Configure →") instead of the inline form; keep its `configured`/`test` status so the hub still reflects Twilio health.

### 8. Tests

- `voice.test.ts`: `endCall` builds the right REST call; `placeTestCall` inline TwiML; `listIncomingNumbers` parse; `bridgeTwiml` omits recording when off + uses custom notice/timeout.
- `calls.test.ts`: `mirrorToMessages` compact body; `completeTranscript` keeps body compact (no transcript inline); hangup sets status.
- Signature verification unit test (valid/invalid/URL-with-query).
- Settings: new voice-option defaults resolve correctly.

---

## Phase 2 — browser softphone (sketch, not built now)

Prereq (owner, one-time in Twilio Console): create an **API Key + Secret**, create a **TwiML App** whose Voice URL points at a new `POST /api/webhooks/voice/outbound`, paste both SIDs + secret into the Twilio tab, then flip **Call mode → softphone**.

Build: add `@twilio/voice-sdk`; `GET /api/calls/voice-token` issues an AccessToken (VoiceGrant) from the API Key/Secret + TwiML App SID; `/api/webhooks/voice/outbound` returns `<Dial record=…><Number>{client}</Number></Dial>` (reuses recording + transcription + mirror + insights); the HUD gains mic-permission + mute + keypad + hangup via the SDK. Recording/transcription/inbox/AI all unchanged.

## Constraints honored

WooCommerce untouched (this is Twilio, not Woo); Omnisend untouched; secrets only in the credentials blob/env (no new env var — HMAC/keys reuse existing patterns); **no local `pnpm db:migrate`** (schema.ts + `db:generate`, applies on prod deploy) for the `operatorPhone` column; login/RBAC + `guardPlugin("calls")` on every route; icons via remix-shim; base-ui Menu banned; Next 16 async params/`decodeURIComponent`, no RSC function props. Each phase ships green (typecheck/lint/test/build/`torsor guard`) + version bump + `changelog.ts` entry, commit, push `main` + `preview`.

## Risks

| Risk | Mitigation |
|---|---|
| Hang-up race with terminal callbacks | `endCall` is best-effort; `applyCallStatus` already idempotent on TERMINAL; HUD reflects DB status, not optimistic-only. |
| Signature check rejects valid Twilio calls behind Vercel | Verify against reconstructed `publicAppUrl()` URL incl. query; keep `?key=` secret as the always-on gate; ship with `voiceVerifySignature` default-on but easily toggled off if a provider path fails. |
| Losing call transcripts from global search | Documented; Calls-view search retains them; re-addable later. |
| HUD polling cost | 4s poll only while the operator has a live call (rare, short-lived); no poll otherwise. |
| Test call bill/abuse | Admin-gated, rings only the operator's own saved number, inline TwiML (no bridge/recording). |
