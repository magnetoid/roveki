"use client";

/**
 * Top-bar "?" help. Opens a modal with up to three tabs:
 *  - "How to use" — fixed, per-page guidance from the page-help registry (instant).
 *  - "Full guide" — a link into the in-app guides, shown only when one covers
 *    this page. A BRIDGE, not the article: rendering the body here would pull the
 *    whole corpus into the client bundle, and this component is mounted on every
 *    route. The lookup it uses (route-guides.ts) imports nothing for that reason.
 *  - "About this page" — an AI explanation of THIS page + a couple of live numbers,
 *    generated on demand (only when the tab is opened) so it costs nothing otherwise.
 */
import { useState } from "react";
import Link from "next/link";
import { RiQuestionLine, RiBookOpenLine, RiSparkling2Line, RiLoader4Line, RiFileTextLine, RiArrowRightLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { Markdown } from "@/components/ui/markdown";
import { getPageHelp } from "@/lib/page-help";
import { guideForRoute } from "@/lib/help/route-guides";

type Tab = "howto" | "guide" | "about";

export function PageHelpButton({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("howto");
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiNumbers, setAiNumbers] = useState<{ label: string; value: string }[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState(false);

  const help = getPageHelp(path);
  // Static lookup, no fetch. AppShell keys this component on the pathname, so it
  // can never be showing a guide for the page you just left.
  const guide = guideForRoute(path);

  async function generate() {
    setAiLoading(true);
    setAiError(false);
    try {
      // Snapshot what's actually on screen right now — every rendered number and
      // label in the page's content region — so the AI explains THIS view, with
      // its real figures, not a generic description of the route.
      const el =
        document.querySelector<HTMLElement>("[data-page-content]") ??
        document.querySelector<HTMLElement>("main");
      const content = (el?.innerText ?? "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 8000);
      const res = await fetch("/api/page-help", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, content }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        text?: string;
        numbers?: { label: string; value: string }[];
        error?: string;
      };
      if (!res.ok || !d.text) throw new Error(d.error ?? "failed");
      setAiText(d.text);
      setAiNumbers(d.numbers ?? []);
    } catch {
      setAiError(true);
    } finally {
      setAiLoading(false);
    }
  }

  function openAbout() {
    setTab("about");
    if (aiText === null && !aiLoading) void generate();
  }

  function onOpen() {
    setOpen(true);
    setTab("howto");
  }

  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        aria-label="Help for this page"
        title="Help for this page"
        className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RiQuestionLine className="size-4" />
      </button>

      <Modal open={open} onClose={() => setOpen(false)} size="3xl">
            <ModalHeader title={help.title} onClose={() => setOpen(false)} />

            {/* Tabs */}
            <div className="flex gap-1 border-b px-2 pt-2">
              <button
                type="button"
                onClick={() => setTab("howto")}
                className={cn(
                  "flex items-center gap-1.5 rounded-t-md px-3 py-1.5 text-sm font-medium",
                  tab === "howto" ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <RiBookOpenLine className="size-4" /> How to use
              </button>
              {guide ? (
                <button
                  type="button"
                  onClick={() => setTab("guide")}
                  className={cn(
                    "flex items-center gap-1.5 rounded-t-md px-3 py-1.5 text-sm font-medium",
                    tab === "guide" ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <RiFileTextLine className="size-4" /> Full guide
                </button>
              ) : null}
              <button
                type="button"
                onClick={openAbout}
                className={cn(
                  "flex items-center gap-1.5 rounded-t-md px-3 py-1.5 text-sm font-medium",
                  tab === "about" ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <RiSparkling2Line className="size-4" /> About this page
              </button>
            </div>

            <ModalBody className="min-h-[26rem]">
              {tab === "howto" ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">{help.summary}</p>
                  <ul className="space-y-1.5">
                    {help.howTo.map((tip, i) => (
                      <li key={i} className="flex gap-2 text-sm">
                        <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                        <span>{tip}</span>
                      </li>
                    ))}
                  </ul>
                  {guide ? (
                    <p className="border-t pt-3 text-sm text-muted-foreground">
                      There&apos;s a fuller guide to this page under <strong>Full guide</strong>.
                    </p>
                  ) : null}
                </div>
              ) : tab === "guide" && guide ? (
                <div className="space-y-4">
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">{guide.section}</div>
                    <h3 className="mt-1 font-heading text-lg font-semibold tracking-tight">{guide.title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">{guide.summary}</p>
                  </div>
                  {/* Modal is portalled and a Link inside it won't close it on its own. */}
                  <Button render={<Link href={guide.href} onClick={() => setOpen(false)} />}>
                    <RiBookOpenLine className="size-4" /> Read the full guide
                    <RiArrowRightLine className="size-4" />
                  </Button>
                  <p className="text-sm text-muted-foreground">
                    Or browse everything in{" "}
                    <Link href="/help" onClick={() => setOpen(false)} className="font-medium text-primary hover:underline">
                      Help &amp; guides
                    </Link>
                    .
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {aiNumbers.length ? (
                    <div className="flex flex-wrap gap-2">
                      {aiNumbers.map((n) => (
                        <span key={n.label} className="inline-flex items-baseline gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1.5 text-xs">
                          <span className="text-muted-foreground">{n.label}</span>
                          <span className="font-semibold tabular-nums text-foreground">{n.value}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {aiLoading ? (
                    <div className="space-y-3 py-4" aria-live="polite">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <RiLoader4Line className="size-4 animate-spin text-primary" /> Reading this page…
                      </div>
                      <div className="space-y-2.5">
                        <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
                        <div className="h-3 w-full animate-pulse rounded bg-muted" />
                        <div className="h-3 w-11/12 animate-pulse rounded bg-muted" />
                        <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
                        <div className="mt-4 h-3 w-1/4 animate-pulse rounded bg-muted" />
                        <div className="h-3 w-full animate-pulse rounded bg-muted" />
                        <div className="h-3 w-10/12 animate-pulse rounded bg-muted" />
                      </div>
                    </div>
                  ) : aiError ? (
                    <div className="space-y-2 py-2 text-sm">
                      <p className="text-muted-foreground">Couldn&rsquo;t generate a reading right now.</p>
                      <Button size="sm" variant="outline" onClick={generate}>
                        <RiSparkling2Line className="size-4" /> Try again
                      </Button>
                    </div>
                  ) : aiText ? (
                    <>
                      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
                        <RiSparkling2Line className="size-3.5" /> AI reading of this page
                      </div>
                      <Markdown text={aiText} />
                      <div className="border-t pt-3">
                        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={generate}>
                          <RiSparkling2Line className="size-4" /> Regenerate
                        </Button>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                      <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <RiSparkling2Line className="size-6" />
                      </span>
                      <p className="max-w-sm text-sm text-muted-foreground">
                        Get a plain-English reading of everything on this screen right now — the real numbers, what they mean, and what to do next.
                      </p>
                      <Button size="sm" onClick={generate}>
                        <RiSparkling2Line className="size-4" /> Explain this page
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </ModalBody>
      </Modal>
    </>
  );
}
