import {
  pgTable,
  integer,
  text,
  jsonb,
  boolean,
  serial,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/pg-core";
import type { SegmentCriteria } from "@/lib/segments/types";
import { ts, projectScope } from "./_core";

/* ------------------------------------------------------------------ */
/* Segments                                                           */
/* ------------------------------------------------------------------ */

export const segments = pgTable(
  "segments",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    slug: text().notNull(),
    name: text().notNull(),
    description: text(),
    kind: text().notNull().default("custom"), // template | custom
    // Membership source: 'dynamic' = evaluated from `criteria` on every sync;
    // 'manual' = a hand-curated list (criteria ignored — members are exactly the
    // rows in segment_members, added/removed by hand and never materialized away).
    mode: text().notNull().default("dynamic"), // dynamic | manual
    category: text(), // rfm | lifecycle | frequency | product | replenishment | value | crosssell | custom
    color: text(), // palette key (see lib/ui/segment-colors); null = default by category
    criteria: jsonb().$type<SegmentCriteria>().notNull(),
    isPrebuilt: boolean().notNull().default(false),
    // Omnisend mapping
    omnisendTag: text(),
    pushEnabled: boolean().notNull().default(false),
    pushProperties: boolean().notNull().default(false),
    pushEvent: text(), // custom event name to fire for members (nullable)
    // materialized state
    memberCount: integer().notNull().default(0),
    lastEvaluatedAt: ts(),
    lastPushedAt: ts(),
    // The tag members actually carry in Omnisend as of the last successful push.
    // When it differs from the current tag (rename / slug change), the next push
    // strips it from every pushed contact — otherwise renames strand the old tag
    // there forever (audit S6).
    lastPushedTag: text(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  // Slug is unique per project (projectId is NOT NULL with a default), not global,
  // so two tenants can each own a segment with the same slug once the pivot lands.
  (t) => [uniqueIndex().on(t.projectId, t.slug), index().on(t.category)],
);

export const segmentMembers = pgTable(
  "segment_members",
  {
    ...projectScope(),
    segmentId: integer().notNull(),
    customerKey: text().notNull(),
    addedAt: ts().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.segmentId, t.customerKey] }),
    index().on(t.customerKey),
  ],
);

export type Segment = typeof segments.$inferSelect;
export type NewSegment = typeof segments.$inferInsert;
