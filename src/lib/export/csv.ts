import Papa from "papaparse";

export interface CsvColumn<T> {
  header: string;
  get: (row: T) => unknown;
}

function fmt(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

// escapeFormulae defends against CSV/DDE injection: a customer-supplied value like
// `=HYPERLINK(...)` / `=WEBSERVICE(...)` (flows in via billing name → export) would
// otherwise execute when the file is opened in Excel/Sheets. It quote-prefixes any
// cell starting with = + - @ (or tab/CR). The custom regex matters: papaparse's
// built-in `/^[=+\-@\t\r].*$/` never matches a cell containing a newline (`.`
// stops at `\n`), so a formula with an embedded line break slipped through
// unescaped. Anchoring on the first character alone closes that.
const UNPARSE = { escapeFormulae: /^[=+\-@\t\r]/ } as const;

/** The BOM makes Excel decode the file as UTF-8 — without it, accented customer
 * names open as mojibake. Written as an escape because a literal zero-width BOM
 * in the source is invisible and gets lost in edits. */
const BOM = "﻿";

/** Papaparse's record separator, and what the chunks below join on. */
const EOL = "\r\n";

/** Rows per emitted chunk. Large enough that per-chunk overhead is irrelevant,
 * small enough that no single string approaches the size of the whole file. */
const CHUNK_ROWS = 500;

/**
 * The CSV as an ordered sequence of chunks, header first.
 *
 * `toCsv` holds three copies of the export at once — the row objects, a full 2-D
 * array of formatted strings, and the finished string — so peak memory is a
 * multiple of a file that grows with the customer base. This yields the same
 * bytes a slice at a time, so a route can stream its response and never hold the
 * whole file.
 *
 * Concatenating every chunk is byte-identical to `toCsv` (pinned by a test).
 * That holds because papaparse quotes any cell containing a newline, so joining
 * records with EOL can neither merge two rows nor split one.
 */
export function* csvChunks<T>(rows: T[], columns: CsvColumn<T>[]): Generator<string> {
  yield BOM + Papa.unparse([columns.map((c) => c.header)], UNPARSE);
  for (let i = 0; i < rows.length; i += CHUNK_ROWS) {
    const body = rows.slice(i, i + CHUNK_ROWS).map((r) => columns.map((c) => fmt(c.get(r))));
    yield EOL + Papa.unparse(body, UNPARSE);
  }
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  let out = "";
  for (const chunk of csvChunks(rows, columns)) out += chunk;
  return out;
}

/** Standard column set for exporting a customer-shaped row. */
export const CUSTOMER_CSV_COLUMNS: CsvColumn<{
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  ordersCount: number;
  totalSpent: string | null;
  rfmSegment: string | null;
  lifecycleStage: string | null;
  recencyDays: number | null;
  predictedNextOrderAt: Date | null;
}>[] = [
  { header: "email", get: (r) => r.email },
  { header: "first_name", get: (r) => r.firstName },
  { header: "last_name", get: (r) => r.lastName },
  { header: "orders", get: (r) => r.ordersCount },
  { header: "total_spent", get: (r) => r.totalSpent },
  { header: "rfm_segment", get: (r) => r.rfmSegment },
  { header: "lifecycle_stage", get: (r) => r.lifecycleStage },
  { header: "recency_days", get: (r) => r.recencyDays },
  { header: "predicted_next_order", get: (r) => r.predictedNextOrderAt },
];
