import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Lightweight, neutral-themed markdown renderer for AI/text output that arrives
 * as plain markdown (paragraphs, `- ` / `1.` lists, `#` headings, `**bold**`,
 * `*italic*`, `code`, links). Deliberately dependency-free — the app has no
 * markdown lib and this covers everything our generators emit.
 *
 * Kaisha's chat has its own violet-accented copy of this; this one is the
 * neutral house style for everywhere else (page help, insights, summaries).
 */

/** Minimal inline markdown → bold, italic, `code`, [links](url). */
/** Exported for the in-app guides: their bodies are a typed block union (so
 * headings can carry stable anchor ids and cross-links can be type-checked), but
 * the leaf strings still want **bold**, *italic*, `code` and [links](/somewhere).
 * Reusing this keeps one inline dialect across AI output and authored docs. */
export function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[2]) nodes.push(<strong key={i++} className="font-semibold text-foreground">{m[2]}</strong>);
    else if (m[3]) nodes.push(<em key={i++}>{m[3]}</em>);
    else if (m[4])
      nodes.push(
        <code key={i++} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.82em]">
          {m[4]}
        </code>,
      );
    else if (m[6])
      nodes.push(
        <a key={i++} href={m[6]} className="font-medium text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary">
          {m[5]}
        </a>,
      );
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Block markdown: fenced code, paragraphs, bullet/numbered lists, headings. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let key = 0;
  const segments = text.split(/(```[\s\S]*?```)/g);

  for (const seg of segments) {
    if (seg.startsWith("```")) {
      const body = seg.replace(/^```[a-zA-Z0-9]*\n?/, "").replace(/```$/, "");
      blocks.push(
        <pre key={key++} className="overflow-x-auto rounded-xl border bg-muted/50 p-3 text-[12.5px] leading-relaxed">
          <code className="font-mono">{body.replace(/\n$/, "")}</code>
        </pre>,
      );
      continue;
    }
    const lines = seg.split("\n");
    let list: { type: "ul" | "ol"; items: string[] } | null = null;
    const flush = () => {
      if (!list) return;
      const items = list.items.map((it, i) => (
        <li key={i} className="pl-1 leading-relaxed marker:text-primary/60">{renderInline(it)}</li>
      ));
      blocks.push(
        list.type === "ul" ? (
          <ul key={key++} className="ml-4 list-disc space-y-1.5">{items}</ul>
        ) : (
          <ol key={key++} className="ml-4 list-decimal space-y-1.5">{items}</ol>
        ),
      );
      list = null;
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      const bullet = line.match(/^\s*[-*]\s+(.*)/);
      const numbered = line.match(/^\s*\d+\.\s+(.*)/);
      const heading = line.match(/^(#{1,3})\s+(.*)/);
      if (bullet) {
        if (list?.type !== "ul") { flush(); list = { type: "ul", items: [] }; }
        list.items.push(bullet[1]);
      } else if (numbered) {
        if (list?.type !== "ol") { flush(); list = { type: "ol", items: [] }; }
        list.items.push(numbered[1]);
      } else {
        flush();
        if (heading) {
          const big = heading[1].length <= 2;
          blocks.push(
            <h3 key={key++} className={cn("font-heading font-semibold tracking-tight text-foreground", big ? "text-base" : "text-sm")}>
              {renderInline(heading[2])}
            </h3>,
          );
        } else if (line.trim()) {
          blocks.push(<p key={key++} className="leading-relaxed text-muted-foreground">{renderInline(line)}</p>);
        }
      }
    }
    flush();
  }
  return <div className={cn("space-y-3 text-sm", className)}>{blocks}</div>;
}
