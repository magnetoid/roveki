import test from "node:test";
import assert from "node:assert/strict";
import { channelReachability, firstSendable, unreachableSummary } from "./reachability";

const OUT = ["email", "sms", "whatsapp", "telegram"] as const;
const ALL_ON = { email: true, sms: true, whatsapp: true, telegram: true };

test("a phone number is not a Telegram address", () => {
  // The bug this module exists to kill: the dialog used to offer Telegram to
  // anyone with a phone, post the phone as the chat id, and let the provider
  // reject it after the operator had written the whole message.
  const state = channelReachability({
    channels: OUT,
    providers: ALL_ON,
    addresses: { email: null, phone: "+447700900000", telegramChatId: null },
  });
  assert.equal(state.sms.ok, true);
  assert.equal(state.whatsapp.ok, true);
  assert.deepEqual(state.telegram, {
    ok: false,
    reason: "No Telegram chat on record — they have to message us first",
  });
  assert.deepEqual(state.email, { ok: false, reason: "No email on file" });
});

test("a disconnected provider is named before a missing address", () => {
  // Both are true of this contact. "No phone on file" is fixable on the contact
  // record; "SMS needs Twilio" is not fixable for this contact at all, so
  // leading with the address would send the operator to edit the wrong thing.
  const state = channelReachability({
    channels: OUT,
    providers: { email: false, sms: false, whatsapp: false, telegram: false },
    addresses: { email: null, phone: null, telegramChatId: null },
  });
  assert.equal(state.email.reason, "Email needs a mailbox — connect one in Settings → Connectors");
  assert.equal(state.sms.reason, "SMS needs Twilio — connect it in Settings → Connectors");
  assert.equal(state.whatsapp.reason, "WhatsApp needs Twilio — connect it in Settings → Connectors");
  assert.equal(state.telegram.reason, "Telegram needs a bot token");
});

test("consent blocks last, in the send route's own words", () => {
  const state = channelReachability({
    channels: OUT,
    providers: ALL_ON,
    addresses: { email: "naomi@example.test", phone: "+447700900000", telegramChatId: "5512" },
    consent: {
      email: { ok: false, reason: "unsubscribed" },
      sms: { ok: false, reason: "do_not_contact" },
      whatsapp: { ok: true },
      telegram: { ok: true },
    },
  });
  assert.equal(state.email.reason, "This customer is unsubscribed from email.");
  assert.equal(
    state.sms.reason,
    "This customer is tagged “Do not contact”. Remove the tag to message them.",
  );
  assert.equal(state.whatsapp.ok, true);
});

test("an unknown provider state never claims the provider is off", () => {
  // A caller that cannot read the credentials (the thread pane knows the
  // addresses but not the connectors) must not make the UI assert a
  // disconnection it never checked.
  const state = channelReachability({
    channels: OUT,
    providers: {},
    addresses: { email: "naomi@example.test", phone: null, telegramChatId: null },
  });
  assert.deepEqual(state.email, { ok: true, reason: null });
  assert.equal(state.sms.reason, "No phone on file");
});

test("the default channel is the first one that can actually carry a message", () => {
  const state = channelReachability({
    channels: OUT,
    providers: { email: false, sms: true, whatsapp: true, telegram: true },
    addresses: { email: "naomi@example.test", phone: "+447700900000", telegramChatId: null },
  });
  // Email is the natural first choice and is the one that would 502 — the picker
  // must skip it rather than open on a dead chip.
  assert.equal(firstSendable(state, OUT), "sms");
  assert.equal(unreachableSummary(state, OUT), null);
});

test("a recipient nothing can reach gets one line, with each reason said once", () => {
  const state = channelReachability({
    channels: OUT,
    providers: ALL_ON,
    addresses: { email: null, phone: null, telegramChatId: null },
  });
  assert.equal(firstSendable(state, OUT), null);
  // SMS and WhatsApp share "No phone on file"; saying it twice reads as two
  // different problems.
  assert.equal(
    unreachableSummary(state, OUT),
    "No email on file · No phone on file · No Telegram chat on record — they have to message us first",
  );
});
