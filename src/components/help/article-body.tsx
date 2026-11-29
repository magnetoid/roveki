/**
 * Rendering an article.
 *
 * A SERVER component, deliberately. It needs no interactivity, and keeping it on
 * the server means no article body ever reaches a browser bundle — which is the
 * whole reason bodies can be declared inline next to their metadata instead of
 * being split into lazily-imported chunks.
 *
 * The switch ends in a `never` assignment. That is not decoration: this repo has
 * no render tests (the suite is .ts-only, no jsdom), so an exhaustive switch is
 * the one structural guarantee available. Adding a block type is a typecheck
 * failure until it is handled here.
 *
 * Embeds expand against modules that import nothing — the operating manual and
 * the metric definitions — so the guides quote one source rather than restating
 * it, and cannot drift from what the rest of the app uses.
 */
import Link from "next/link";
import { renderInline } from "@/components/ui/markdown";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import {
  RiInformationLine,
  RiLightbulbLine,
  RiAlertLine,
  RiShieldCheckLine,
  RiArrowRightLine,
} from "@/lib/icons/remix-shim";
import type { CalloutTone, HelpBlock, StaticEmbed } from "@/lib/help";
import { CONCEPTS, TARGETING_WAYS, PLAYS, AUTOMATION_RECIPES, CHANNELS, ACCOUNT_TYPES, TIPS, WORKFLOW } from "@/lib/help/playbook";
import { METRIC_GROUPS } from "@/lib/help/glossary";
import { METRIC_HELP } from "@/lib/ui/metric-help";
import { cn } from "@/lib/utils";

const CALLOUT: Record<CalloutTone, { cls: string; Icon: typeof RiInformationLine }> = {
  note: { cls: "border-sky-500/40 bg-sky-50/60 dark:bg-sky-500/10", Icon: RiInformationLine },
  tip: { cls: "border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-500/10", Icon: RiLightbulbLine },
  warning: { cls: "border-amber-500/40 bg-amber-50/60 dark:bg-amber-500/10", Icon: RiAlertLine },
  safety: { cls: "border-violet-500/40 bg-violet-50/60 dark:bg-violet-500/10", Icon: RiShieldCheckLine },
};

/** A term/definition pair — the shape most embeds reduce to.
 *  Splits on a blank line so an embed can compose several sentences into one
 *  definition without them running together. */
function DefList({ items }: { items: { term: string; text: string }[] }) {
  return (
    <dl className="space-y-3">
      {items.map((d, i) => (
        <div key={i} className="rounded-xl border bg-card/40 p-3">
          <dt className="text-sm font-medium">{d.term}</dt>
          <dd className="mt-1 space-y-1.5 text-sm leading-relaxed text-muted-foreground">
            {d.text.split("\n\n").map((para, j) => (
              <p key={j}>{renderInline(para)}</p>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Embed({ source }: { source: StaticEmbed }) {
  switch (source.id) {
    case "concepts":
      return <DefList items={CONCEPTS.map((c) => ({ term: c.title, text: `${c.what} — ${c.why}` }))} />;
    case "targeting-ways":
      return <DefList items={TARGETING_WAYS.map((t) => ({ term: t.title, text: `${t.how} **Best for:** ${t.bestFor}` }))} />;
    case "plays":
      // Anchored per key so the segment-detail strategy card can deep-link
      // straight to the play it is already showing a summary of.
      return (
        <div className="space-y-4">
          {Object.values(PLAYS).map((play) => (
            <section key={play.key} id={play.key} className="scroll-mt-24 rounded-xl border bg-card/40 p-4">
              <h3 className="font-heading text-base font-medium">{play.name}</h3>
              <p className="mt-1 text-sm leading-relaxed">{renderInline(play.whatItIs)}</p>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{renderInline(play.whyItMatters)}</p>
              <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8rem_1fr]">
                {(
                  [
                    ["Who to target", play.howToTarget],
                    ["Channel", play.channel],
                    ["Timing", play.timing],
                    ["Offer", play.offer],
                    ["Watch", play.kpi],
                    ["Goes wrong when", play.pitfall],
                  ] as const
                )
                  .filter(([, v]) => Boolean(v))
                  .map(([label, v]) => (
                    <div key={label} className="contents">
                      <dt className="font-medium text-muted-foreground">{label}</dt>
                      <dd className="leading-relaxed">{renderInline(v as string)}</dd>
                    </div>
                  ))}
              </dl>
              {play.build?.length ? (
                <ol className="mt-3 ml-5 list-decimal space-y-1 text-sm">
                  {play.build.map((s, j) => (
                    <li key={j} className="pl-1 leading-relaxed">{renderInline(s)}</li>
                  ))}
                </ol>
              ) : null}
            </section>
          ))}
        </div>
      );
    case "automation-recipes":
      return (
        <div className="space-y-4">
          {AUTOMATION_RECIPES.map((r, i) => (
            <section key={i} className="rounded-xl border bg-card/40 p-4">
              <h3 className="font-heading text-base font-medium">{r.name}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{renderInline(r.when)}</p>
              <p className="mt-2 text-sm"><span className="font-medium">Trigger:</span> {renderInline(r.trigger)}</p>
              <ol className="mt-2 ml-5 list-decimal space-y-1 text-sm">
                {r.steps.map((s, j) => (
                  <li key={j} className="pl-1 leading-relaxed">{renderInline(s)}</li>
                ))}
              </ol>
              {r.note ? <p className="mt-2 text-sm text-muted-foreground">{renderInline(r.note)}</p> : null}
            </section>
          ))}
        </div>
      );
    case "channels":
      return (
        <DefList
          items={CHANNELS.map((c) => ({
            term: c.channel,
            text: `${c.bestFor}\n\n**Avoid:** ${c.avoid}\n\n**Tip:** ${c.tip}`,
          }))}
        />
      );
    case "account-types":
      return <DefList items={ACCOUNT_TYPES.map((a) => ({ term: a.type, text: `${a.whatTheyAre} **Lever:** ${a.lever}` }))} />;
    case "tips":
      return <DefList items={TIPS.map((t) => ({ term: t.title, text: t.body }))} />;
    case "workflow":
      return <DefList items={WORKFLOW.map((w) => ({ term: w.step, text: w.detail }))} />;
    case "glossary": {
      const group = METRIC_GROUPS.find((g) => g.id === source.group);
      if (!group) return null;
      return (
        <>
          <p className="mb-3 text-sm text-muted-foreground">{group.blurb}</p>
          <DefList items={group.keys.map((k) => ({ term: k, text: METRIC_HELP[k] }))} />
        </>
      );
    }
    default: {
      const _exhaustive: never = source;
      return _exhaustive;
    }
  }
}

function Block({ b }: { b: HelpBlock }) {
  switch (b.t) {
    case "p":
      return <p className="leading-relaxed">{renderInline(b.text)}</p>;
    case "h":
      return (
        <h2 id={b.id} className="scroll-mt-24 pt-2 font-heading text-lg font-medium tracking-tight">
          {b.text}
        </h2>
      );
    case "bullets":
      return (
        <ul className="ml-5 list-disc space-y-1.5">
          {b.items.map((it, i) => (
            <li key={i} className="pl-1 leading-relaxed">{renderInline(it)}</li>
          ))}
        </ul>
      );
    case "steps":
      return (
        <ol className="ml-5 list-decimal space-y-3">
          {b.items.map((s, i) => (
            <li key={i} className="pl-1 leading-relaxed">
              <span>{renderInline(s.do)}</span>
              {s.then ? <span className="mt-0.5 block text-sm text-muted-foreground">{renderInline(s.then)}</span> : null}
              {s.at ? (
                <Link href={s.at} className="mt-1 inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  <RiArrowRightLine className="size-3.5" />
                  {s.at}
                </Link>
              ) : null}
            </li>
          ))}
        </ol>
      );
    case "callout": {
      const { cls, Icon } = CALLOUT[b.tone];
      return (
        <Alert className={cn(cls)}>
          <Icon className="size-4" />
          <AlertTitle>{b.title}</AlertTitle>
          <AlertDescription className="leading-relaxed">{renderInline(b.text)}</AlertDescription>
        </Alert>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {b.head.map((th, i) => (
                  // normal-case: these headings are the guide author's own words
                  // from the markdown, not column names we chose — the app's
                  // small-caps header would rewrite their capitalisation.
                  <TableHead key={i} className="text-13 normal-case">
                    {renderInline(th)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {b.rows.map((row, i) => (
                <TableRow key={i}>
                  {row.map((td, j) => (
                    <TableCell key={j} className="align-top leading-relaxed">{renderInline(td)}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {b.caption ? <p className="mt-2 text-xs text-muted-foreground">{b.caption}</p> : null}
        </div>
      );
    case "defs":
      return <DefList items={b.items} />;
    case "route":
      return (
        <div>
          <Button variant="outline" size="sm" render={<Link href={b.href} />}>
            {b.label}
            <RiArrowRightLine className="size-4" />
          </Button>
          {b.sub ? <span className="ml-2 text-xs text-muted-foreground">{b.sub}</span> : null}
        </div>
      );
    case "embed":
      return <Embed source={b.source} />;
    default: {
      // Adding a block type without handling it here is a typecheck failure.
      const _exhaustive: never = b;
      return _exhaustive;
    }
  }
}

export function ArticleBody({ body }: { body: HelpBlock[] }) {
  return (
    <div className="space-y-4 text-[0.9375rem]">
      {body.map((b, i) => (
        <Block key={i} b={b} />
      ))}
    </div>
  );
}
