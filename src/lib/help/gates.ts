/**
 * Turning a gate into the sentence a user reads.
 *
 * Every label is DERIVED, never written out. "Manager and above" as a literal
 * survives a role rename and quietly starts lying — which is the exact failure
 * the /about roles grid shipped (it listed four roles when there have been five
 * for some time). `roleLabel` is the single source; PLUGIN_LABELS is pinned
 * against the real registry by freshness.test.ts.
 *
 * roles.ts imports nothing, so calling it here is safe even though this module
 * ends up in a client bundle. `@/lib/plugins` would NOT be safe — it reaches the
 * database — which is why plugin names come from the pinned map instead.
 */
import { roleLabel } from "@/lib/roles";
import { PLUGIN_LABELS, type HelpGate } from "./types";

export function gateLabel(gate: HelpGate): string {
  switch (gate.kind) {
    case "role":
      return `${roleLabel(gate.min)} and above`;
    case "plugin":
      return `Needs the ${PLUGIN_LABELS[gate.id]} plugin`;
    case "commerce":
      return "Roles that can see store data";
    case "admin":
      return "Super Admin only";
    case "needs":
      return gate.text;
    default: {
      const _exhaustive: never = gate;
      return _exhaustive;
    }
  }
}

/** Which colour family the badge uses. Access limits and switchable features
 *  read differently to a user, so they should not look identical. */
export function gateTone(gate: HelpGate): "role" | "plugin" | "needs" {
  switch (gate.kind) {
    case "role":
    case "commerce":
    case "admin":
      return "role";
    case "plugin":
      return "plugin";
    case "needs":
      return "needs";
    default: {
      const _exhaustive: never = gate;
      return _exhaustive;
    }
  }
}
