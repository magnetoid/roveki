"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { toast } from "sonner";
import { RiLoader4Line, RiUploadLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { formatNumber } from "@/lib/format";

interface ParsedRow {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  company: string | null;
}

interface ImportResult {
  created: number;
  skippedExisting: number;
  skippedInvalid: number;
}

const MAX_ROWS = 5000;

/** Case-insensitive header lookup so `Email` / `FIRSTNAME` etc. still map. */
function field(row: Record<string, unknown>, name: string): string | null {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.trim().toLowerCase() === lower) {
      const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
      return s || null;
    }
  }
  return null;
}

export function ImportCustomersDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  function reset() {
    setRows([]);
    setFileName(null);
    setResult(null);
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setResult(null);
    Papa.parse<Record<string, unknown>>(f, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const parsed = res.data
          .map((r) => ({
            email: field(r, "email"),
            firstName: field(r, "firstName"),
            lastName: field(r, "lastName"),
            phone: field(r, "phone"),
            company: field(r, "company"),
          }))
          .filter((r) => r.email || r.firstName || r.lastName || r.phone || r.company);
        setRows(parsed);
        setFileName(f.name);
        if (!parsed.length) toast.error("No rows found — check the CSV has an email header row");
      },
      error: () => toast.error("Could not parse that file as CSV"),
    });
  }

  function submit() {
    if (!rows.length) return toast.error("Choose a CSV file first");
    if (rows.length > MAX_ROWS) return toast.error(`Imports are capped at ${MAX_ROWS} rows per file`);
    start(async () => {
      try {
        const res = await fetch("/api/customers/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rows }),
        });
        const d = (await res.json().catch(() => ({}))) as ImportResult & { error?: string };
        if (!res.ok) throw new Error(d.error ?? "Import failed");
        setResult(d);
        toast.success(
          `${d.created} contact(s) created · ${d.skippedExisting} already existed · ${d.skippedInvalid} invalid`,
        );
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Import failed");
      }
    });
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <RiUploadLine /> Import CSV
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} size="4xl">
        <ModalHeader title="Import customers from CSV" onClose={() => setOpen(false)} />

        <ModalBody className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Expected header row:{" "}
            <code className="font-mono text-xs">email,firstName,lastName,phone,company</code>. Only{" "}
            <code className="font-mono text-xs">email</code> is required; rows with invalid emails are
            skipped and existing customers are left untouched. Up to {formatNumber(MAX_ROWS)} rows.
          </p>
          <input type="file" accept=".csv,text/csv,text/plain" onChange={onFile} className="block text-sm" />
          {fileName ? (
            <p className="text-sm">
              <span className="font-medium">{fileName}</span>{" "}
              <span className="text-muted-foreground">— {formatNumber(rows.length)} row(s) parsed</span>
            </p>
          ) : null}
          {result ? (
            <p className="text-sm text-muted-foreground">
              {result.created} created · {result.skippedExisting} already existed · {result.skippedInvalid}{" "}
              invalid
            </p>
          ) : null}
        </ModalBody>

        <ModalFooter>
          <Button
            variant="outline"
            onClick={() => {
              reset();
              setOpen(false);
            }}
          >
            Close
          </Button>
          <Button onClick={submit} disabled={pending || !rows.length}>
            {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiUploadLine className="size-4" />}
            Import {rows.length ? formatNumber(rows.length) : ""} row(s)
          </Button>
        </ModalFooter>
      </Modal>
    </>
  );
}
