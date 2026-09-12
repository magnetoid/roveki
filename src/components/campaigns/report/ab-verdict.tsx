/**
 * The subject A/B panel on a campaign report: what each subject drew, which one
 * won, and the one sentence that says why.
 *
 * Server component. Every figure and every word arrives already computed — the
 * rates from `campaignEngagement().testVariants`, the sentence from
 * `campaigns/report-copy.ts` — so this file decides layout and nothing else.
 * That split is the point: the verdict is arithmetic that can be unit-tested
 * without a DOM, and a component that re-derived it would be a second opinion
 * able to disagree with the first.
 *
 * The blocks are ordered by the CALLER (winner first once decided, A then B
 * while testing) rather than sorted here, because "which is first" is part of
 * the finding and belongs next to the code that knows the phase.
 */
import { Eyebrow, Panel } from "@/components/briefing/primitives";
import { AnswerLine } from "@/components/briefing/notices";
import { TONE_TEXT, TONE_TINT } from "@/components/briefing/tone";
import type { AbVariantStat, AbVerdict } from "@/lib/campaigns/report-copy";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** A rate with no denominator is not 0% — it is unmeasured, and says so. */
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "—");

export interface AbVariantBlock {
  variant: "a" | "b";
  /** "B — WINNER" / "A" — the caller words it because it knows the phase. */
  eyebrow: string;
  subject: string;
  winner: boolean;
  /** The TEST COHORT's figures, or null when this variant sent nothing. */
  stat: AbVariantStat | null;
}

export function AbTestPanel({
  caption,
  winnerMetric,
  verdict,
  blocks,
}: {
  caption: React.ReactNode;
  winnerMetric: "opens" | "clicks";
  verdict: AbVerdict;
  blocks: AbVariantBlock[];
}) {
  return (
    <Panel title="Subject A/B test" caption={caption}>
      <div className="flex flex-col gap-2.5">
        {blocks.map((b) => {
          const s = b.stat;
          // The deciding metric is emphasised on BOTH blocks — it is the pair of
          // numbers the reader is being asked to compare — but only the winner's
          // is coloured, because colouring the loser's would read as approval of
          // the subject that lost.
          const decided = (metric: "opens" | "clicks") =>
            cn(metric === winnerMetric && "font-black", metric === winnerMetric && b.winner && TONE_TEXT.ok);
          return (
            <div
              key={b.variant}
              className={cn("rounded-[7px] border p-3", b.winner ? TONE_TINT.ok : "bg-muted/20")}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <Eyebrow className={b.winner ? TONE_TEXT.ok : undefined}>{b.eyebrow}</Eyebrow>
                {s ? (
                  <span className="text-[11.5px] tabular-nums text-muted-foreground">
                    {formatNumber(s.sent)} sent · <span className={decided("opens")}>{pct(s.opens, s.sent)}</span>{" "}
                    opened · <span className={decided("clicks")}>{pct(s.clicks, s.sent)}</span> clicked
                  </span>
                ) : (
                  <span className="text-[11.5px] text-muted-foreground">not sent yet</span>
                )}
              </div>
              <p
                className={cn(
                  "mt-1.5 text-[13px] font-bold leading-[1.45]",
                  b.winner ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {b.subject}
              </p>
            </div>
          );
        })}
      </div>
      <AnswerLine lead={verdict.lead} className="mt-3.5">
        {verdict.rest}
      </AnswerLine>
    </Panel>
  );
}
