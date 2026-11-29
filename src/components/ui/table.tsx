import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The table, in the redesign's grammar.
 *
 * Every list screen in the app renders through these eight components, so the
 * canvases' table treatment is expressed HERE rather than re-typed per page.
 * Four things carry it, all taken from the canvases' own measurements:
 *
 *   header  11px / weight 900 / uppercase / 0.07em tracking, muted, on a faint
 *           ground. The canvases never use a heavy foreground header — the
 *           column names are scaffolding, and the data is the thing.
 *   divider border-border/60 rather than full-strength border. The canvases
 *           separate rows at oklch(0.95) while framing the table at 0.922, so
 *           the outer frame reads stronger than the rows inside it.
 *   rhythm  12px vertical cell padding, which is what lets a two-line primary
 *           cell (name over email) sit in a row without cramping.
 *   scale   13px body, so a table row and a briefing row are the same size.
 *
 * Horizontal padding stays modest (px-3, not the canvases' 22px) because their
 * tables sit flush against a card's edge and ours sit inside one that already
 * has a gutter — matching the number would double it.
 */
function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-13", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("bg-muted/40 [&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-border/60 transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-9 px-3 text-left align-middle text-11 font-semibold tracking-[0.07em] whitespace-nowrap text-muted-foreground uppercase [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-3 py-3 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
