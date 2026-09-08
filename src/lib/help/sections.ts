/**
 * The guide sections, in reading order.
 *
 * Eight of the nine mirror something a user can point at — a menu group or a
 * setup surface — because the commonest way in is the "?" button on a page, so
 * route → section has to be obvious. `reference` is the deliberate exception: it
 * holds the cross-cutting truths that belong to no single screen.
 *
 * Sections are declared here even before their content lands, so the shape of
 * the guides is stable and a link written today keeps working. A section with no
 * articles is simply not rendered.
 */
import type { HelpSection } from "./types";
import { SECTION_START } from "./content/start";
import { SECTION_SETUP } from "./content/setup";
import { SECTION_EVERYDAY } from "./content/everyday";
import { SECTION_SALES } from "./content/sales";
import { SECTION_MARKETING } from "./content/marketing";
import { SECTION_STRATEGY } from "./content/strategy";
import { SECTION_INSIGHT } from "./content/insight";
import { SECTION_ADMIN } from "./content/admin";
import { SECTION_REFERENCE } from "./content/reference";

export const HELP_SECTIONS: HelpSection[] = [
  SECTION_START,
  SECTION_SETUP,
  SECTION_EVERYDAY,
  SECTION_SALES,
  SECTION_MARKETING,
  SECTION_STRATEGY,
  SECTION_INSIGHT,
  SECTION_ADMIN,
  SECTION_REFERENCE,
];
