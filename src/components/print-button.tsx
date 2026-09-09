"use client";

import { RiPrinterLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/**
 * Export the current page as a PDF via the browser's print dialog.
 * A print stylesheet (globals.css) hides the nav/controls and lays the report
 * out cleanly; the document title sets the PDF filename + header.
 */
export function PrintButton({ title }: { title: string }) {
  function exportPdf() {
    const previous = document.title;
    const stamp = new Date().toISOString().slice(0, 10);
    document.title = `Roveki CRM — ${title} — ${stamp}`;
    const restore = () => {
      document.title = previous;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print();
  }

  return (
    <Button variant="outline" size="sm" onClick={exportPdf}>
      <RiPrinterLine /> Export PDF
    </Button>
  );
}
