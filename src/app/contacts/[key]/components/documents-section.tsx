import { CollapsibleSection } from "@/components/dashboard/collapsible-section";
import { DocumentsPanel } from "@/components/customers/documents-panel";
import type { listDocuments } from "@/lib/compliance/documents";

type Documents = Awaited<ReturnType<typeof listDocuments>>;

export function DocumentsSection({
  customerKey,
  docs,
  configured,
  canEdit,
}: {
  customerKey: string;
  docs: Documents;
  configured: boolean;
  canEdit: boolean;
}) {
  return (
    <CollapsibleSection title={`Documents${docs.length ? ` (${docs.length})` : ""}`}>
      <DocumentsPanel
        customerKey={customerKey}
        documents={docs.map((d) => ({
          id: d.id,
          filename: d.filename,
          url: d.url,
          type: d.type ?? null,
          size: d.size,
          createdAt: d.createdAt ? d.createdAt.toISOString() : null,
        }))}
        configured={configured}
        canEdit={canEdit}
      />
    </CollapsibleSection>
  );
}
