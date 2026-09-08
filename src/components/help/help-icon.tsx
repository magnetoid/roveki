/**
 * Section icon name → rendered icon.
 *
 * The registry stores icons as strings so it stays React-free, which is what
 * lets every test import it without pulling in FontAwesome.
 *
 * Exposed as a COMPONENT rather than a lookup returning one: assigning the
 * result to a capitalised local and rendering it is indistinguishable, to the
 * react-hooks/static-components lint rule, from defining a component inside
 * render. Taking the name as a prop sidesteps that and reads better anyway.
 *
 * Falls back rather than throwing — a section with the wrong icon is a cosmetic
 * bug; an unrenderable guides page is not.
 */
import {
  RiBookOpenLine,
  RiFlagLine,
  RiCompass3Line,
  RiBookmarkLine,
  RiPlugLine,
  RiSunLine,
  RiShakeHandsLine,
  RiMegaphoneLine,
  RiBarChartLine,
  RiShieldCheckLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";

const ICONS: Record<string, RemixiconComponentType> = {
  RiFlagLine,
  RiPlugLine,
  RiSunLine,
  RiShakeHandsLine,
  RiMegaphoneLine,
  RiCompass3Line,
  RiBarChartLine,
  RiShieldCheckLine,
  RiBookmarkLine,
  RiBookOpenLine,
};

export function HelpIcon({ name, className }: { name: string; className?: string }) {
  const Glyph = ICONS[name] ?? RiBookOpenLine;
  return <Glyph className={className} />;
}

/** Every name this module can resolve — asserted against the registry by a test,
 *  so a section can't silently ship with the fallback icon. */
export const HELP_ICON_NAMES = Object.keys(ICONS);
