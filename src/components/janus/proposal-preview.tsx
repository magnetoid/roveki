/**
 * What a proposal would actually do, shown to the person deciding.
 *
 * Everything here is rendered as plain text. Part of it Janus wrote, and Janus
 * reads customer email — so nothing from a proposal is ever treated as markup or
 * as a link target.
 */
type Payload = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function ProposalPreview({ tool, payload }: { tool: string; payload: unknown }) {
  const p = (payload && typeof payload === "object" ? payload : {}) as Payload;

  if (tool === "send_message") {
    return (
      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
        <div className="text-xs text-muted-foreground">
          {str(p.channel) === "email" ? "Email" : str(p.channel) === "sms" ? "SMS" : "WhatsApp"} to{" "}
          <span className="font-bold text-foreground">{str(p.customerKey)}</span>
        </div>
        {str(p.subject) ? <div className="mt-1.5 font-bold">{str(p.subject)}</div> : null}
        <p className="mt-1.5 whitespace-pre-wrap break-words">{str(p.body)}</p>
      </div>
    );
  }

  if (tool === "bulk_add_tag") {
    const keys = Array.isArray(p.customerKeys) ? (p.customerKeys as unknown[]).map(String) : [];
    return (
      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
        <div>
          Tag <span className="font-bold">“{str(p.tag)}”</span> on {keys.length} customers
        </div>
        <p className="mt-1.5 break-words text-xs text-muted-foreground">
          {keys.slice(0, 12).join(", ")}
          {keys.length > 12 ? ` and ${keys.length - 12} more` : ""}
        </p>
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
