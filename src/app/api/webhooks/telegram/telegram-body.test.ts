// → src/app/api/webhooks/telegram/telegram-body.test.ts (audit E10, v0.5.126)
import { test } from "node:test";
import assert from "node:assert/strict";
import { telegramMessageBody } from "./route";

/**
 * REGRESSION (audit E10): the webhook only ingested messages with a `text`
 * field. A customer replying with a PHOTO of a prescription, a document, a voice
 * note, or any media — with or without a caption — was silently dropped, so the
 * team never saw the reply. telegramMessageBody derives a storable body from
 * text, a media caption, or a placeholder for a caption-less attachment.
 */

test("plain text passes through", () => {
  assert.equal(telegramMessageBody({ text: "hello" }), "hello");
});

test("a media caption is used as the body (previously dropped)", () => {
  assert.equal(telegramMessageBody({ caption: "my prescription", photo: [{}] }), "my prescription");
});

test("caption-less media still ingests with a placeholder", () => {
  assert.equal(telegramMessageBody({ photo: [{}] }), "[photo]");
  assert.equal(telegramMessageBody({ document: { file_name: "scan.pdf" } }), "[file: scan.pdf]");
  assert.equal(telegramMessageBody({ document: {} }), "[file]");
  assert.equal(telegramMessageBody({ voice: {} }), "[voice message]");
  assert.equal(telegramMessageBody({ video: {} }), "[video]");
  assert.equal(telegramMessageBody({ audio: {} }), "[audio]");
  assert.equal(telegramMessageBody({ sticker: { emoji: "🎉" } }), "[sticker 🎉]");
  assert.equal(telegramMessageBody({ sticker: {} }), "[sticker]");
  assert.equal(telegramMessageBody({ location: {} }), "[location]");
  assert.equal(telegramMessageBody({ contact: {} }), "[contact card]");
});

test("text wins over a caption when both somehow present", () => {
  assert.equal(telegramMessageBody({ text: "t", caption: "c", photo: [{}] }), "t");
});

test("a truly empty message (service event, no media) yields null → skipped", () => {
  assert.equal(telegramMessageBody({}), null);
  assert.equal(telegramMessageBody(null), null);
  assert.equal(telegramMessageBody(undefined), null);
  assert.equal(telegramMessageBody({ photo: [] }), null, "an empty photo array is not media");
});
