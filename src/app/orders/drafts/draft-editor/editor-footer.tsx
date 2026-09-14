"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/** The draft's status and the two actions that leave this page. */
export function EditorFooter({
  error,
  editing,
  status,
  saving,
  canSave,
  onSave,
  onDelete,
}: {
  error: string | null;
  editing: boolean;
  status: string | undefined;
  saving: boolean;
  /** False with no lines — an empty draft is not a draft. */
  canSave: boolean;
  onSave: () => void;
  onDelete: () => void;
}) {
  return (
    <>
{error ? <p className="text-sm text-destructive">{error}</p> : null}
<div className="flex items-center justify-between">
  <div>
    {editing && status ? <Badge variant="outline" className="capitalize">{status}</Badge> : null}
  </div>
  <div className="flex gap-2">
    {editing ? (
      <Button type="button" variant="ghost" onClick={onDelete} disabled={saving}>
        Delete
      </Button>
    ) : null}
    <Button type="button" onClick={onSave} disabled={saving || !canSave}>
      {saving ? "Saving…" : editing ? "Save changes" : "Create draft"}
    </Button>
  </div>
</div>
    </>
  );
}
