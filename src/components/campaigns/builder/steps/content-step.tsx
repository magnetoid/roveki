"use client";

import { useRef, type RefObject } from "react";
import Link from "next/link";
import { RiPaletteLine, RiSendPlaneLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { RichTextEditor, type RichTextHandle } from "@/components/ui/rich-text-editor";
import { Notice } from "@/components/briefing/notices";
import { SMS_MAX_LEN } from "@/lib/campaigns/types";
import { Section, GateBanner } from "../section";

/**
 * The tokens buildTemplateVars() actually fills from the customer's own row, in
 * TEMPLATE_VARIABLES order.
 *
 * Chips show the TOKEN, not a friendly label. The old row showed "First name"
 * while inserting `{first_name}`, which taught people a string that doesn't
 * exist — and a token they then typed by hand into the designer would render
 * literally to every recipient. Single braces, with `{token|fallback}` for a
 * default; `{{…}}` is another product's syntax and would go out as-is.
 *
 * {name}, {clinic} and {product} are deliberately absent: the first two
 * substitute invented fallbacks ("there", "your clinic") and the third is
 * always empty outside an automation step that sets it.
 */
const MERGE_TOKENS = [
  "{first_name}",
  "{last_name}",
  "{full_name}",
  "{company}",
  "{city}",
  "{country}",
  "{email}",
] as const;

const TOKEN_CAPTION = "Filled in per recipient at send time. Preview them against a real contact in the Preview panel.";

/** One wrapping row of insert-at-caret token pills, shared by the email editor
 * and the SMS textarea so both teach the same list. */
function MergeTokenChips({
  tokens,
  onInsert,
  caption,
}: {
  tokens: readonly string[];
  onInsert: (token: string) => void;
  caption: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {tokens.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onInsert(t)}
          title={`Insert ${t}`}
          className="rounded-full bg-muted px-[9px] py-[3px] font-mono text-[11.5px] font-bold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {t}
        </button>
      ))}
      <span className="self-center text-[11.5px] leading-[1.4] text-muted-foreground">{caption}</span>
    </div>
  );
}

export function ContentStep({
  campaignId,
  emailChannel,
  body,
  setBody,
  saveBody,
  insertMerge,
  bodyRef,
  testing,
  sendTest,
  issues,
  designLocked,
  onEditInline,
  aiSlot,
}: {
  campaignId: number;
  emailChannel: boolean;
  body: string;
  setBody: (v: string) => void;
  saveBody: () => void;
  /** SMS path: insert at the textarea caret (and save, since a caret edit never
   *  blurs). The email path goes through the editor handle instead. */
  insertMerge: (token: string) => void;
  bodyRef: RefObject<HTMLTextAreaElement | null>;
  testing: boolean;
  sendTest: () => void;
  issues?: string[];
  /** This campaign has a saved designer project, which the designer loads in
   *  preference to `body` — so writing here would be silently discarded until
   *  the design is dropped. Locked until the sender says that is what they want. */
  designLocked: boolean;
  onEditInline: () => void;
  /** "Draft with AI" prompt panel (AI-configured only). Graceful-off. */
  aiSlot?: React.ReactNode;
}) {
  const rich = useRef<RichTextHandle | null>(null);

  return (
    <Section
      title={emailChannel ? "Content" : "Message"}
      hint={
        emailChannel
          ? "Write here, or open the visual designer for a branded layout."
          : "Write the message. Insert a token to personalise it per recipient."
      }
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={sendTest} disabled={testing || !body.trim()}>
            {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />} Send
            test to me
          </Button>
          {emailChannel ? (
            // `from=build` is what brings you BACK here. Without it the
            // designer's Exit went to the campaign detail page and the wizard
            // was simply abandoned mid-flow.
            <Button size="sm" render={<Link href={`/campaigns/${campaignId}/design?from=build`} />}>
              <RiPaletteLine className="size-4" /> {body.trim() ? "Edit in designer" : "Open designer"}
            </Button>
          ) : null}
        </div>
      }
    >
      <GateBanner
        issues={issues}
        action={
          !body.trim() ? (
            emailChannel ? (
              <Button size="sm" render={<Link href={`/campaigns/${campaignId}/design?from=build`} />}>
                Open designer
              </Button>
            ) : (
              <Button size="sm" onClick={() => bodyRef.current?.focus()}>
                Write it
              </Button>
            )
          ) : null
        }
      />

      {emailChannel ? (
        designLocked ? (
          <>
            <Notice
              tone="info"
              lead="Built in the designer:"
              action={
                <Button size="sm" variant="outline" onClick={onEditInline}>
                  Edit here instead
                </Button>
              }
            >
              this email&rsquo;s layout lives in the visual editor, which is what the designer reopens. Writing here
              replaces that layout with plain text.
            </Notice>
            {/* No editor on stage while the design owns the body: a text box you
                can type into whose contents are then thrown away is worse than
                no text box. The rail's preview is the read-only view. */}
          </>
        ) : (
          <div className="space-y-2.5">
            {/* Saved on blur, like every other field in the wizard — React's
                blur bubbles, so one handler covers the toolbar and the surface. */}
            <div onBlur={saveBody}>
              <RichTextEditor
                value={body}
                onChange={setBody}
                minHeight="210px"
                placeholder="Hi {first_name}, …"
                className="rounded-[10px] [&_.rich-content]:px-4 [&_.rich-content]:py-[18px] [&_.rich-content]:text-[13px] [&_.rich-content]:leading-[1.7]"
                onReady={(h) => {
                  rich.current = h;
                }}
              />
            </div>
            <MergeTokenChips
              tokens={MERGE_TOKENS}
              // The insert lands in the editor and rides the same blur-save as
              // typing; a PATCH per chip click would be three writes for one
              // sentence.
              onInsert={(t) => rich.current?.insertText(t)}
              caption={TOKEN_CAPTION}
            />
            {aiSlot}
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          <MergeTokenChips tokens={MERGE_TOKENS} onInsert={insertMerge} caption={TOKEN_CAPTION} />
          <textarea
            ref={bodyRef}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onBlur={saveBody}
            rows={9}
            maxLength={SMS_MAX_LEN}
            placeholder={`Hi {first_name}, …`}
            className="w-full resize-y rounded-[10px] border bg-background px-4 py-[18px] text-[13px] leading-[1.7] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="flex justify-end text-[11.5px] text-muted-foreground">
            <span className={cn("tabular-nums", body.length > SMS_MAX_LEN ? "text-delta-down" : "")}>
              {body.length}/{SMS_MAX_LEN}
            </span>
          </div>
        </div>
      )}
    </Section>
  );
}
