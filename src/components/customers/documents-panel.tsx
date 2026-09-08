"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiDeleteBinLine, RiFileTextLine, RiUploadLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DOCUMENT_TYPES, documentTypeLabel } from "@/lib/crm/constants";
import { formatBytes, formatRelative } from "@/lib/format";

interface DocItem {
  id: number;
  filename: string;
  url: string;
  type: string | null;
  size: number | null;
  createdAt: string | Date | null;
}

export function DocumentsPanel({
  customerKey,
  documents,
  configured,
  canEdit,
}: {
  customerKey: string;
  documents: DocItem[];
  configured: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [uploadType, setUploadType] = useState("");
  const [filterType, setFilterType] = useState("");
  const [deleting, setDeleting] = useState<number | null>(null);

  function upload(file: File) {
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    if (uploadType) fd.append("type", uploadType);
    fetch(`/api/customers/${encodeURIComponent(customerKey)}/documents`, { method: "POST", body: fd })
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (res.ok) {
          toast.success("Document uploaded");
          router.refresh();
        } else {
          toast.error(d.error ?? "Upload failed");
        }
      })
      .finally(() => {
        setBusy(false);
        if (fileRef.current) fileRef.current.value = "";
      });
  }

  async function del(id: number) {
    const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/documents?id=${id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      toast.success("Deleted");
      router.refresh();
    } else toast.error("Delete failed");
  }

  const shown = filterType ? documents.filter((d) => d.type === filterType) : documents;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold">Documents</h3>
        {canEdit && configured ? (
          <div className="flex items-center gap-2">
            <select
              value={uploadType}
              onChange={(e) => setUploadType(e.target.value)}
              className="h-8 rounded-md border bg-background px-2 text-xs"
              title="Document type for the next upload"
            >
              <option value="">Type…</option>
              {DOCUMENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
              }}
            />
            <Button size="sm" variant="outline" className="gap-1" disabled={busy} onClick={() => fileRef.current?.click()}>
              <RiUploadLine className="size-4" /> {busy ? "Uploading…" : "Upload"}
            </Button>
          </div>
        ) : null}
      </div>

      {configured && documents.some((d) => d.type) ? (
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="h-8 rounded-md border bg-background px-2 text-xs"
          aria-label="Filter documents by type"
        >
          <option value="">All types</option>
          {DOCUMENT_TYPES.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
      ) : null}

      {!configured ? (
        <p className="text-sm text-muted-foreground">
          Document storage is off. Set <code className="font-mono text-xs">BLOB_READ_WRITE_TOKEN</code> to enable.
        </p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No documents.</p>
      ) : (
        <ul className="space-y-1">
          {shown.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 text-sm">
              <a
                href={`/api/customers/${encodeURIComponent(customerKey)}/documents/${d.id}/download`}
                target="_blank"
                rel="noreferrer"
                className="flex min-w-0 items-center gap-2 hover:underline"
              >
                <RiFileTextLine className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{d.filename}</span>
              </a>
              {d.type ? <Badge variant="secondary" className="shrink-0">{documentTypeLabel(d.type)}</Badge> : null}
              <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                <span>{formatBytes(d.size, { empty: "", kbDigits: 0 })}</span>
                <span suppressHydrationWarning>· {formatRelative(d.createdAt)}</span>
                {canEdit ? (
                  <button onClick={() => setDeleting(d.id)} className="hover:text-destructive">
                    <RiDeleteBinLine className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this document?"
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleting !== null) await del(deleting);
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
