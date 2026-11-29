/**
 * What a proposal would actually do, shown to the person deciding.
 *
 * Everything here is rendered as plain text. Part of it Janus wrote, and Janus
 * reads customer email — so nothing from a proposal is ever treated as markup or
 * as a link target.
 */
type Payload = Record<string, unknown>;

/** The record a delete proposal points at, looked up when the queue is read —
 * or `null` when it is already gone. `{"noteId": 7}` tells an approver nothing;
 * the decision would rest on Janus's own description of what it wants deleted. */
export interface ProposalRecord {
  kind: "note" | "task";
  text: string;
  detail: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function ProposalPreview({ tool, payload, record }: { tool: string; payload: unknown; record?: ProposalRecord | null }) {
  const p = (payload && typeof payload === "object" ? payload : {}) as Payload;

  if (tool === "delete_note" || tool === "delete_task") {
    return (
      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
        <div className="text-xs text-muted-foreground">{tool === "delete_note" ? "This note would be deleted" : "This task would be deleted"}</div>
        {record ? (
          <>
            <p className="mt-1.5 whitespace-pre-wrap break-words">{record.text}</p>
            <div className="mt-1.5 text-xs text-muted-foreground">{record.detail}</div>
          </>
        ) : (
          <p className="mt-1.5 text-muted-foreground">It no longer exists. Approving will do nothing; declining clears this.</p>
        )}
      </div>
    );
  }

  if (tool === "send_message") {
    return (
      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
        <div className="text-xs text-muted-foreground">
          {str(p.channel) === "email" ? "Email" : str(p.channel) === "sms" ? "SMS" : "WhatsApp"} to{" "}
          <span className="font-medium text-foreground">{str(p.customerKey)}</span>
        </div>
        {str(p.subject) ? <div className="mt-1.5 font-medium">{str(p.subject)}</div> : null}
        <p className="mt-1.5 whitespace-pre-wrap break-words">{str(p.body)}</p>
      </div>
    );
  }

  if (tool === "bulk_add_tag") {
    const keys = Array.isArray(p.customerKeys) ? (p.customerKeys as unknown[]).map(String) : [];
    return (
      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
        <div>
          Tag <span className="font-medium">“{str(p.tag)}”</span> on {keys.length} customers
        </div>
        {keys.length <= 12 ? (
          <p className="mt-1.5 break-words text-xs text-muted-foreground">{keys.join(", ")}</p>
        ) : (
          // Every address, not a sample: the approver is agreeing to all of them.
          <details className="mt-1.5 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">Show all {keys.length} customers</summary>
            <p className="mt-1.5 max-h-60 overflow-y-auto break-words">{keys.join(", ")}</p>
          </details>
        )}
      </div>
    );
  }

  // Anything else: the request as it will be run, nothing hidden.
  return (
    <pre className="overflow-x-auto rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed whitespace-pre-wrap break-words">
      {JSON.stringify(p, null, 2)}
    </pre>
  );
}
