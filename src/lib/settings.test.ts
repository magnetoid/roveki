import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveGatewayModel, DEFAULT_GATEWAY_MODEL } from "./settings";

test("the default gateway model is a free-tier-friendly, provider-qualified id", () => {
  // Regression guard for the AI fallback fix: a premium default (e.g. Claude)
  // errors on the gateway free tier and silently drops every AI feature to rules.
  assert.equal(DEFAULT_GATEWAY_MODEL, "google/gemini-2.5-flash");
  assert.ok(DEFAULT_GATEWAY_MODEL.includes("/"), "must be creator/model qualified");
});

test("resolveGatewayModel keeps a valid provider-qualified id", () => {
  assert.equal(resolveGatewayModel("openai/gpt-4o-mini"), "openai/gpt-4o-mini");
  assert.equal(resolveGatewayModel("anthropic/claude-haiku-4-5"), "anthropic/claude-haiku-4-5");
});

test("resolveGatewayModel falls back to the default for empty/unqualified ids", () => {
  assert.equal(resolveGatewayModel(null), DEFAULT_GATEWAY_MODEL);
  assert.equal(resolveGatewayModel(undefined), DEFAULT_GATEWAY_MODEL);
  assert.equal(resolveGatewayModel(""), DEFAULT_GATEWAY_MODEL);
  assert.equal(resolveGatewayModel("  "), DEFAULT_GATEWAY_MODEL);
  assert.equal(resolveGatewayModel("gpt-5-4"), DEFAULT_GATEWAY_MODEL); // not provider-qualified
});
