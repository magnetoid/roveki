import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WeekScore } from "./rail";

const score = {
  weekStart: "2026-11-30",
  weekStartLabel: "Mon 30 Nov",
  attributedPence: 624000,
  attributedOrders: 3,
  avgReplyHours: 2,
  repliesMeasured: 4,
  tasksCleared: 1,
  tasksDueThisWeek: 2,
};
const money = (pence: number) => `£${pence / 100}`;

test("with the store on, This week shows the revenue influenced", () => {
  const html = renderToStaticMarkup(h(WeekScore, { score, money, storeOn: true }));
  assert.match(html, /Revenue influenced/);
  assert.match(html, /£6240/);
});

test("with the store off, This week leaves out revenue and keeps replies and tasks", () => {
  const html = renderToStaticMarkup(h(WeekScore, { score, money, storeOn: false }));
  assert.doesNotMatch(html, /Revenue influenced/);
  assert.doesNotMatch(html, /after a CRM click/);
  assert.doesNotMatch(html, /£6240/);
  assert.match(html, /Avg reply time/);
  assert.match(html, /Tasks cleared/);
});
