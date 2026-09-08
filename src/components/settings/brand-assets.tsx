"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { RiDeleteBinLine, RiFileTextLine, RiLoader4Line, RiUploadLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

interface BrandAssetItem {
  id: number;
  filename: string;
  size: number | null;
  contentType: string | null;
  createdAt: string | null;
}

function formatSize(bytes: number | null) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BrandAssets() {
  const [assets, setAssets] = useState<BrandAssetItem[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BrandAssetItem | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    () =>
      fetch("/api/brand/assets")
        .then(async (res) => {
          const d = (await res.json().catch(() => ({}))) as { assets?: BrandAssetItem[]; error?: string };
          if (!res.ok) throw new Error(d.error ?? "Could not load brand assets");
          setAssets(d.assets ?? []);
        })
        .catch((e: unknown) => {
          setAssets([]);
          toast.error(e instanceof Error ? e.message : "Could not load brand assets");
        }),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function upload(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/brand/assets", { method: "POST", body: form });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Upload failed");
      toast.success("Asset uploaded");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function del(asset: BrandAssetItem) {
    setDeletingId(asset.id);
    try {
      const res = await fetch(`/api/brand/assets?id=${asset.id}`, { method: "DELETE" });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Delete failed");
      toast.success("Asset deleted");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <CardTitle className="text-base">Brand assets</CardTitle>
            <CardDescription>
              Logos and photos the AI can reference. Stored privately — served only to signed-in users.
            </CardDescription>
          </div>
          <div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,*/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
            <Button variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiUploadLine className="size-4" />}{" "}
              Upload
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {assets === null ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <RiLoader4Line className="size-4 animate-spin" /> Loading assets…
          </div>
        ) : assets.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            No assets yet — upload your logo and a few brand photos (max 10MB each).
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {assets.map((a) => {
              const isImage = a.contentType?.startsWith("image/");
              return (
                <div key={a.id} className="group relative">
                  {isImage ? (
                    <Image
                      src={`/api/brand/assets/${a.id}/download`}
                      alt={a.filename}
                      width={320}
                      height={320}
                      unoptimized
                      className="aspect-square w-full rounded-md border bg-muted/20 object-contain"
                    />
                  ) : (
                    <div className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-md border bg-muted/20 p-3 text-center">
                      <RiFileTextLine className="size-8 text-muted-foreground" />
                      <span className="max-w-full truncate text-xs text-muted-foreground">{a.filename}</span>
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={`Delete ${a.filename}`}
                    disabled={deletingId === a.id}
                    onClick={() => setPendingDelete(a)}
                    className="absolute right-1 top-1 bg-background/80 opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    {deletingId === a.id ? (
                      <RiLoader4Line className="size-3.5 animate-spin" />
                    ) : (
                      <RiDeleteBinLine className="size-3.5" />
                    )}
                  </Button>
                  <div className="mt-1 truncate text-xs text-muted-foreground" title={a.filename}>
                    {a.filename}
                    {a.size != null ? ` · ${formatSize(a.size)}` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={pendingDelete ? `Delete "${pendingDelete.filename}"?` : ""}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (pendingDelete) await del(pendingDelete);
        }}
        onClose={() => setPendingDelete(null)}
      />
    </Card>
  );
}
