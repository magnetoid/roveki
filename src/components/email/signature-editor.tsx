"use client";

/** Personal email signature editor (§email): a visual (Lexical) editor for the
 * HTML signature with a raw-HTML source toggle, plus a separate plain-text
 * signature. Saved to the user row; appended to outgoing email on send. */
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { RiCodeSSlashLine, RiEyeLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RichTextEditor } from "@/components/ui/rich-text-editor";

export function SignatureEditor({
  initialHtml,
  initialText,
}: {
  initialHtml: string;
  initialText: string;
}) {
  const [html, setHtml] = useState(initialHtml);
  const [text, setText] = useState(initialText);
  const [source, setSource] = useState(false); // false = visual editor, true = raw HTML
  const [saving, startSave] = useTransition();

  function save() {
    startSave(async () => {
      const res = await fetch("/api/settings/signature", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ html, text }),
      });
      if (res.ok) toast.success("Signature saved");
      else toast.error("Couldn't save the signature");
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label>HTML signature</Label>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setSource((s) => !s)}
            title={source ? "Visual editor" : "Edit HTML source"}
          >
            {source ? <RiEyeLine /> : <RiCodeSSlashLine />}
            {source ? "Visual editor" : "Edit HTML"}
          </Button>
        </div>
        {source ? (
          <textarea
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            spellCheck={false}
            placeholder="<p>Jane Doe<br>Derma Direct</p>"
            className="min-h-[8rem] w-full rounded-md border bg-background px-3 py-2 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-ring"
          />
        ) : (
          <RichTextEditor
            value={html}
            onChange={setHtml}
            placeholder="Your name, role, links…"
            minHeight="8rem"
          />
        )}
        <p className="text-xs text-muted-foreground">
          The visual editor keeps standard formatting and links. For images, tables or custom
          styling, use <span className="font-medium">Edit HTML</span>.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label>Plain-text signature</Label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"Jane Doe\nDerma Direct\n0800 000 0000"}
          className="min-h-[5rem] w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <p className="text-xs text-muted-foreground">
          Used when an email is sent as plain text (no formatting).
        </p>
      </div>

      <Button onClick={save} disabled={saving} size="sm">
        {saving ? "Saving…" : "Save signature"}
      </Button>
    </div>
  );
}
