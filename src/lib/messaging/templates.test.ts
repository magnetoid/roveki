import { test } from "node:test";
import assert from "node:assert/strict";
import { renderTemplate, templateMatchesChannel, channelLabel } from "./templates";

test("renderTemplate fills known placeholders", () => {
  assert.equal(
    renderTemplate("Hi {name} at {clinic}", { name: "Mark", clinic: "LUMIFUL", product: "" }),
    "Hi Mark at LUMIFUL",
  );
});

test("renderTemplate replaces unknown placeholders with empty string", () => {
  assert.equal(renderTemplate("Hi {name}, re {product}", { name: "Mark" }), "Hi Mark, re ");
  assert.equal(renderTemplate("{missing}", {}), "");
});

test("renderTemplate leaves text without placeholders untouched", () => {
  assert.equal(renderTemplate("No variables here.", { name: "x" }), "No variables here.");
});

test("templateMatchesChannel: 'any' matches every channel, others are exact", () => {
  assert.equal(templateMatchesChannel("any", "sms"), true);
  assert.equal(templateMatchesChannel("any", "email"), true);
  assert.equal(templateMatchesChannel("email", "email"), true);
  assert.equal(templateMatchesChannel("email", "sms"), false);
});

test("channelLabel falls back to the raw value for unknown channels", () => {
  assert.equal(channelLabel("definitely-not-a-channel"), "definitely-not-a-channel");
});

test("renderTemplate supports {token|fallback} and treats blank values as missing", () => {
  assert.equal(renderTemplate("Hi {first_name|there}", { first_name: "Alex" }), "Hi Alex");
  assert.equal(renderTemplate("Hi {first_name|there}", { first_name: "" }), "Hi there");
  assert.equal(renderTemplate("Hi {first_name|there}", {}), "Hi there");
  assert.equal(renderTemplate("Hi {first_name|there}", { first_name: "   " }), "Hi there", "whitespace-only is blank");
  assert.equal(renderTemplate("{a} & {b|B}", { a: "x" }), "x & B");
});

test("renderTemplate keeps back-compat: baked defaults render, unknown tokens empty", () => {
  assert.equal(renderTemplate("Hi {name} at {clinic}", { name: "there", clinic: "your clinic" }), "Hi there at your clinic");
  assert.equal(renderTemplate("re {missing}", {}), "re ");
});
