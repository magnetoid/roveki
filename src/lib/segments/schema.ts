import { z } from "zod";
import { CONDITION_FIELDS, type SegmentCriteria } from "./types";

/** Runtime validation for the segment criteria DSL (see ./types + ./evaluate).
 * The tree SHAPE (match enum, arrays, nesting) is enforced here, so a malformed
 * body is rejected at the boundary before it can reach the SQL builder.
 *
 * The accepted fields come STRAIGHT FROM ./types — they used to be hand-copied
 * into this file twice, under a comment claiming they were kept in sync. They
 * were not, and the field that had drifted (lastCallOutcome) was one the builder
 * offered: you could see its live count and then be refused on save. Deriving
 * both from CONDITION_FIELDS makes that gap unexpressible. */
export const SEGMENT_FIELDS = CONDITION_FIELDS;

const fieldSchema = z.enum(CONDITION_FIELDS);
const opSchema = z.enum(["eq", "ne", "gt", "gte", "lt", "lte", "in", "not_in", "between", "is_null", "not_null"]);

const conditionSchema = z.object({
  field: fieldSchema,
  op: opSchema,
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()])), z.null()]).optional(),
  productId: z.number().optional(),
  categoryId: z.number().optional(),
  days: z.number().optional(),
  tag: z.string().optional(),
});

export const criteriaSchema: z.ZodType<SegmentCriteria> = z.lazy(() =>
  z.object({
    match: z.enum(["all", "any"]),
    conditions: z.array(conditionSchema),
    groups: z.array(criteriaSchema).optional(),
  }),
);
