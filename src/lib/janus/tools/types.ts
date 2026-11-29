import { z } from "zod";

/**
 * What a Janus tool is.
 *
 * `risk` is the whole point of the type. It is declared on the tool, read by the
 * dispatcher, and decides what a call is allowed to do:
 *
 *  - `read`   looks. Always allowed.
 *  - `write`  makes an ordinary, reversible change (a note, a task, a tag).
 *             Runs straight away, as Janus, audited.
 *  - `risky`  deletes, changes many records at once, or sends something to a
 *             customer. Never runs from Janus's door: it becomes a proposal a
 *             person approves. The owner's rule, 2026-11-28.
 */
export type Risk = "read" | "write" | "risky";

export interface ToolContext {
  /** The Janus user's id — the author of whatever this call writes. */
  actorId: number;
  /** Set only when a person approved this call: who. */
  approvedBy?: number;
}

/** What a call touches, so it can be linked, audited and found for erasure. */
export interface Subject {
  entity?: string;
  entityId?: string;
  customerKey?: string;
}

type Args<S extends z.ZodRawShape> = z.infer<z.ZodObject<S>>;

export interface AgentTool<S extends z.ZodRawShape = z.ZodRawShape> {
  /** snake_case; what Janus calls. */
  name: string;
  /** A few words for people. */
  title: string;
  /** For Janus: what it does and when to use it. */
  description: string;
  risk: Risk;
  input: S;
  /** Valid arguments. Shown in the catalog, and what the registry test runs
   * `summarize` against — so a tool cannot ship without a readable summary. */
  example: Args<S>;
  /** One plain sentence saying what THIS call does, for the activity log and the
   * approvals queue: "Send an email to ana@example.com". */
  summarize: (args: Args<S>) => string;
  subject?: (args: Args<S>) => Subject;
  run: (args: Args<S>, ctx: ToolContext) => Promise<unknown>;
}

/** Identity function that keeps each tool's argument types. */
export function defineTool<S extends z.ZodRawShape>(tool: AgentTool<S>): AgentTool<S> {
  return tool;
}

/** A registry holds tools of every argument shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous list; each tool is typed where it is defined
export type AnyTool = AgentTool<any>;

/**
 * An expected "no": the customer does not exist, they have unsubscribed, the
 * record is already gone. Thrown by a tool, returned to Janus as an ordinary
 * answer with the reason — NOT as an error, because three errors in a row make
 * Janus stop calling Roveki altogether for a minute.
 */
export class ToolRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolRefusal";
  }
}
