/**
 * Notices — the prose forms between a page headline and a bare label.
 *
 * `Answer` is the one 23px sentence that opens a page. These are everything
 * below it: the section finding, the tinted verdict, the brief band. They are
 * separate primitives because four 23px sentences on one page compete with
 * each other and none of them wins.
 *
 * Everything here renders text the CALLER computed. Per ADR 0016 a narrated
 * number is one the SQL produced and the page reads aloud, so these components
 * take finished strings and never derive a claim of their own.
 *
 * All server components.
 */
import { cn } from "@/lib/utils";
import { Eyebrow } from "./primitives";
import { TONE_TEXT, TONE_TINT, type Tone } from "./tone";

/* ------------------------------------------------------------ answer line --- */

/**
 * The computed sentence at body size: a bold first clause carrying the finding,
 * then the qualification. `size="section"` is the heading-adjacent variant that
 * opens a section rather than a page.
 */
export function AnswerLine({
  lead,
  children,
  size = "body",
  className,
}: {
  lead: React.ReactNode;
  children?: React.ReactNode;
  size?: "body" | "section";
  className?: string;
}) {
  return (
    <p
      className={cn(
        "max-w-[70ch] text-pretty text-muted-foreground",
        size === "section" ? "text-[16.5px] leading-[1.45]" : "text-[13.5px] leading-[1.55]",
        className,
      )}
    >
      <span className="font-bold text-foreground">{lead}</span>
      {children ? <> {children}</> : null}
    </p>
  );
}

/**
 * An anchored section opener: small-caps marker above a finding. The anchor id
 * is what a section nav scroll-spies on.
 */
export function SectionFinding({
  id,
  eyebrow,
  lead,
  children,
}: {
  id?: string;
  eyebrow: React.ReactNode;
  lead: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-20">
      <Eyebrow>{eyebrow}</Eyebrow>
      <AnswerLine size="section" lead={lead} className="mt-[7px]">
        {children}
      </AnswerLine>
    </div>
  );
}

/* ---------------------------------------------------------------- notice --- */

/**
 * A tinted callout that states a verdict and, where there is one, offers the
 * fix. This is the "can I send this / is the system healthy / what is blocking
 * me" object — it replaces three near-identical amber boxes that each said what
 * was wrong and none of which said what to do about it.
 */
export function Notice({
  tone,
  lead,
  children,
  action,
  items,
  className,
}: {
  tone: Tone;
  /** The bold coloured opener — "Blocking send:", "Send-ready:", "Degraded:". */
  lead: string;
  children?: React.ReactNode;
  /** The fix. A notice that names a problem without a route to it is a dead end. */
  action?: React.ReactNode;
  /** Bulleted specifics beneath the sentence. */
  items?: string[];
  className?: string;
}) {
  return (
    <div className={cn("rounded-[8px] border px-3.5 py-3", TONE_TINT[tone], className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 text-[12.5px] leading-[1.55] text-foreground">
          <span className={cn("font-black", TONE_TEXT[tone])}>{lead}</span>{" "}
          {children}
        </p>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {items && items.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1">
          {items.map((i) => (
            <li key={i} className="flex gap-2 text-[12px] leading-[1.5] text-foreground/85">
              <span className={cn("mt-[7px] size-1 shrink-0 rounded-full", TONE_TEXT[tone])} aria-hidden />
              {i}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------- action brief --- */

/**
 * The brief band at the top of a record: one sentence about this account, then
 * the two-to-four figures that sentence rests on. It is `Answer` compressed to
 * a bordered strip — a record page's headline cannot be 23px, because the
 * record's NAME is the 23px thing.
 */
export function ActionBrief({
  eyebrow,
  sentence,
  cells,
}: {
  eyebrow?: React.ReactNode;
  sentence: React.ReactNode;
  cells: { key: string; label: string; value: React.ReactNode; tone?: Tone }[];
}) {
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 lg:flex-row lg:items-center lg:gap-5">
      <div className="min-w-0 flex-1">
        {eyebrow ? <Eyebrow className="mb-1.5">{eyebrow}</Eyebrow> : null}
        <p className="text-[14.5px] leading-[1.5] text-foreground">{sentence}</p>
      </div>
      {cells.length > 0 ? (
        <>
          <div className="hidden w-px self-stretch bg-border lg:block" aria-hidden />
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            {cells.map((c) => (
              <div key={c.key} className="min-w-0">
                <div className="text-[11px] font-black uppercase tracking-[0.07em] text-muted-foreground">
                  {c.label}
                </div>
                <div
                  className={cn(
                    "mt-[3px] text-[16px] font-black tabular-nums",
                    c.tone ? TONE_TEXT[c.tone] : "text-foreground",
                  )}
                >
                  {c.value}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------- rail card --- */

/**
 * A sidebar card whose heading is a small-caps eyebrow rather than a title.
 * `Panel` is the page-grid card with a 14.5px black `<h3>`; in a 300px rail
 * that heading is louder than the content it introduces.
 */
export function RailCard({
  eyebrow,
  meta,
  tone = "neutral",
  children,
}: {
  eyebrow: React.ReactNode;
  /** Right-aligned caption on the eyebrow's baseline. */
  meta?: React.ReactNode;
  tone?: Tone;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("rounded-[10px] border p-3.5", tone === "neutral" ? "bg-card" : TONE_TINT[tone])}>
      <div className="flex items-baseline justify-between gap-3">
        <Eyebrow>{eyebrow}</Eyebrow>
        {meta ? <span className="shrink-0 text-[11.5px] text-muted-foreground">{meta}</span> : null}
      </div>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}
