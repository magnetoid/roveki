"use client";

import { Button } from "@/components/ui/button";
import type { RefObject } from "react";
import Link from "next/link";
import { Switch } from "@/components/ui/switch";
import { Notice, RailCard } from "@/components/briefing/notices";
import type { EmailBrand } from "@/lib/campaigns/email-theme";
import {
  BRAND_ACCENT_CAPTION,
  NOTHING_SELECTED_CAPTION,
  PICKS_FORGOTTEN_HINT,
  PRODUCT_SNAPSHOT_CAPTION,
  type SendReadiness,
} from "@/lib/campaigns/designer-copy";
import { cn } from "@/lib/utils";
import type { CampaignProduct } from "@/lib/campaigns/commerce-mjml";
import { BooksRail, CheckReader } from "./books-rail";

/**
 * The designer's right rail: what the selected block is, what the brand gives
 * it, whether the campaign can be sent — and under those, the GrapesJS Style /
 * Settings / Layers managers, which are mounted into this column rather than
 * into the editor's own tabbed panel.
 *
 * Every row here states what the CODE can do, not what an email builder is
 * usually assumed to do. Three of the mockup's rows had no implementation
 * behind them at all ("Usual basket" as a product source, a prefilled-cart
 * link, a per-design accent palette); they are absent, and the rows that
 * replaced them say plainly where their value comes from.
 */

/* ------------------------------------------------------- segmented control --- */

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Two-to-three exclusive choices in a bordered track. Shared with the top bar's
 * Desktop/Mobile switch and the Preview modal, which had grown two hand-rolled
 * copies of the same twelve lines.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled,
  ariaLabel,
  className,
}: {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (next: T) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className={cn("flex rounded-lg border p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={disabled}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded px-2 py-1 text-xs outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
            o.value === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- setting row --- */

/**
 * A label/value row in a rail card. `DataHealth` renders the visually closest
 * thing but takes `HealthRow[]` — a status dot and an age string — so it cannot
 * hold a switch or a button, and `BarRows` is a proportion bar. `hint` is not
 * optional decoration: it is where a row says why its value is what it is.
 */
export function SettingRow({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="border-b py-[7px] last:border-b-0 last:pb-0 first:pt-0">
      <div className="flex items-center justify-between gap-3">
        <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
        <span className="min-w-0 text-right text-xs font-medium text-foreground">{children}</span>
      </div>
      {hint ? <p className="mt-[3px] text-xs leading-[1.45] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/* ----------------------------------------------------------------- the rail --- */

/** What the rail knows about the component GrapesJS has selected. */
export interface SelectedBlock {
  /** The name GrapesJS puts in the canvas badge — "Text", "Products", "Section". */
  label: string;
  /** One of ours, or null for a stock MJML block. */
  kind: "products" | "footer" | "books" | null;
  /** Columns in a products section — 1 to 3. */
  columns: number;
  /** Whether the snapshot carries price lines; null once the design has been
   *  reopened and the picks that produced it are gone. */
  showPrices: boolean | null;
}

export type RailTab = "style" | "settings" | "layers";

/** The Dynamic newsletters books block's picks and handlers, for its rail. */
export interface BooksRailProps {
  picks: CampaignProduct[];
  showPrices: boolean;
  onMove: (index: number, dir: -1 | 1) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
  onShowPricesChange: (next: boolean) => void;
}

const TABS: SegmentedOption<RailTab>[] = [
  { value: "style", label: "Style" },
  { value: "settings", label: "Settings" },
  { value: "layers", label: "Layers" },
];

export function SettingsRail({
  selected,
  brand,
  width,
  readiness,
  tab,
  onTabChange,
  onChooseProducts,
  onShowPricesChange,
  books,
  styleRef,
  traitRef,
  layerRef,
}: {
  selected: SelectedBlock | null;
  brand: EmailBrand;
  /** The mj-body width read off the project, e.g. "600px". */
  width: string;
  /** Campaign-only: the template and automation designers have no wizard to
   *  report a Content gate for, so they pass null and the note is absent. */
  readiness: SendReadiness | null;
  tab: RailTab;
  onTabChange: (next: RailTab) => void;
  onChooseProducts: () => void;
  onShowPricesChange: (next: boolean) => void;
  /** Present when the designer can hold a books block (campaigns only). */
  books?: BooksRailProps;
  styleRef: RefObject<HTMLDivElement | null>;
  traitRef: RefObject<HTMLDivElement | null>;
  layerRef: RefObject<HTMLDivElement | null>;
}) {
  const eyebrow = selected ? `Selected block · ${selected.label}` : "Selected block";
  return (
    <div className="flex flex-col gap-3 p-3">
      <RailCard eyebrow={eyebrow}>
        {!selected ? (
          <p className="text-xs leading-[1.5] text-muted-foreground">{NOTHING_SELECTED_CAPTION}</p>
        ) : selected.kind === "products" ? (
          <>
            <div className="flex flex-col">
              <SettingRow
                label="Source"
                hint="The only source there is: nothing here reads a customer's own order history."
              >
                <Button type="button" variant="outline" size="xs" onClick={onChooseProducts}>
                  Specific products — change…
                </Button>
              </SettingRow>
              <SettingRow label="Products shown" hint="Up to 3. They stack into one column on a phone.">
                <span className="tabular-nums">{selected.columns}</span>
              </SettingRow>
              <SettingRow
                label="Show prices"
                hint={selected.showPrices == null ? PICKS_FORGOTTEN_HINT : "Turning this off re-inserts the block without its price lines."}
              >
                {selected.showPrices == null ? (
                  <span className="text-muted-foreground">As picked</span>
                ) : (
                  <Switch
                    size="sm"
                    checked={selected.showPrices}
                    onCheckedChange={onShowPricesChange}
                    aria-label="Show prices in this product block"
                  />
                )}
              </SettingRow>
              <SettingRow
                label="Link to"
                hint="The product's own page on your store. A prefilled cart would need the shop's address, which nothing in settings holds."
              >
                Product page
              </SettingRow>
            </div>
            <p className="mt-2.5 text-xs leading-[1.45] text-muted-foreground">{PRODUCT_SNAPSHOT_CAPTION}</p>
          </>
        ) : selected.kind === "books" && books ? (
          <BooksRail {...books} />
        ) : selected.kind === "footer" ? (
          <p className="text-xs leading-[1.5] text-muted-foreground">
            Type your sender name and postal address straight into the block. The unsubscribe link is added at send
            time, so the footer does not carry one.
          </p>
        ) : (
          <p className="text-xs leading-[1.5] text-muted-foreground">
            Edit it on the canvas; Style and Settings below change how it looks and behaves.
          </p>
        )}
      </RailCard>

      {selected?.kind === "books" && books ? (
        <RailCard eyebrow="Check a reader">
          <CheckReader productIds={books.picks.map((p) => p.id)} />
        </RailCard>
      ) : null}

      <RailCard eyebrow="Brand">
        <div className="flex flex-col">
          <SettingRow label="Accent colour">
            {brand.color ? (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="size-3 shrink-0 rounded-sm border"
                  style={{ backgroundColor: brand.color }}
                  aria-hidden
                />
                <span className="font-mono text-xs">{brand.color}</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Not set</span>
            )}
          </SettingRow>
          <SettingRow label="Logo" hint={brand.logo ? undefined : "New emails open without a logo header until one is set."}>
            {brand.logo ? "from Brand settings" : <span className="text-muted-foreground">Not set</span>}
          </SettingRow>
          <SettingRow label="Width" hint="The mj-body width this design was built at.">
            <span className="tabular-nums">{width}</span>
          </SettingRow>
        </div>
        <p className="mt-2.5 text-xs leading-[1.45] text-muted-foreground">
          {BRAND_ACCENT_CAPTION}{" "}
          <Link href="/settings/brand" className="font-medium text-foreground hover:underline">
            Change in Settings → Brand
          </Link>
          .
        </p>
      </RailCard>

      {readiness ? (
        <Notice tone={readiness.tone} lead={readiness.lead}>
          {readiness.sentence}
        </Notice>
      ) : null}

      {/* The GrapesJS managers. Mounted into this column at init (appendTo) so
          the editor's own tabbed panel can stay hidden — two panels of block
          settings, one of them empty, is the layout this screen replaces. */}
      <div className="mt-1 flex flex-col gap-2">
        <Segmented value={tab} options={TABS} onChange={onTabChange} ariaLabel="Block editor panel" />
        <div className={cn("min-w-0", tab !== "style" && "hidden")} ref={styleRef} />
        <div className={cn("min-w-0", tab !== "settings" && "hidden")} ref={traitRef} />
        <div className={cn("min-w-0", tab !== "layers" && "hidden")} ref={layerRef} />
      </div>
    </div>
  );
}
