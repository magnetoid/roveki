"use client";

import { useState } from "react";
import { DraftEditor, type DraftEditorData } from "../draft-editor";
import { SendToStore, type PayLinkTarget } from "./send-to-store";

/**
 * Pairs the draft editor with the send panel so they can agree on one thing: has
 * the operator changed the draft since it was last saved?
 *
 * They are otherwise independent — the editor holds its fields in local state,
 * while "Create order in store" builds the order from the SAVED row on the
 * server. Left unlinked, an operator who sets a delivery charge and clicks
 * Create without saving gets an order for the goods alone, silently underbilling
 * the customer. Since the send panel's own copy tells them to set delivery
 * "above", that path was easy to walk into. The Create button is therefore
 * blocked while there are unsaved changes.
 */
export function DraftWorkspace({
  initial,
  send,
  storeQuotes,
}: {
  initial: DraftEditorData;
  /** Settings → Delivery: may the editor ask the store to price delivery? */
  storeQuotes: boolean;
  send: {
    draftId: number;
    draftStatus: string;
    delivery: { label: string; amount: number } | null;
    currency: string | null;
    wooOrderId: number | null;
    storeOrder: { status: string | null; total: number | null; datePaid: string | null } | null;
    payUrl: string | null;
    hasCatalogueItems: boolean;
    hasCustomLines: boolean;
    transport: { available: boolean; reason: string | null; detail: string | null };
    payLink: PayLinkTarget;
  };
}) {
  const [dirty, setDirty] = useState(false);
  return (
    <>
      <DraftEditor initial={initial} onDirtyChange={setDirty} storeQuotes={storeQuotes} />
      <SendToStore {...send} unsavedChanges={dirty} />
    </>
  );
}
