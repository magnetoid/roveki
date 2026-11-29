"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, SparklesIcon, Undo2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import type { SegmentCriteria } from "@/lib/segments/types";
import { formatNumber } from "@/lib/format";

interface Generated {
  name: string;
  category: string;
  criteria: SegmentCriteria;
  description: string;
  count: number;
}

const EXAMPLES = [
  "VIP clinics that haven't ordered in 60 days",
  "Spent over £2,000 in the last 90 days",
  "Lapsed customers with 5+ lifetime orders",
  "Overdue to reorder and tagged Filler buyer",
];

export function AiSegmentGenerator({ aiOn }: { aiOn: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<Generated | null>(null);
  const [name, setName] = useState("");

  function reset() {
    setResult(null);
    setName("");
  }

  async function generate() {
    if (!description.trim()) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch("/api/segments/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ description }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Generation failed");
      setResult(data as Generated);
      setName((data as Generated).name);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setLoading(false);
    }
  }

  async function create() {
    if (!result) return;
    setCreating(true);
    try {
      const res = await fetch("/api/segments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim() || result.name, category: result.category, criteria: result.criteria }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not create segment");
      toast.success("Segment created");
      setOpen(false);
      reset();
      setDescription("");
      router.push(`/segments/${data.segment.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create segment");
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="gap-1"
        onClick={() => setOpen(true)}
        title={aiOn ? "Generate a segment from a description" : "Configure AI in Settings to enable"}
      >
        <SparklesIcon className="size-4 text-violet-500" /> AI segment
      </Button>

      <Modal open={open} onClose={() => { setOpen(false); reset(); }} size="lg">
        <ModalHeader
          title={
            <span className="flex items-center gap-2">
              <SparklesIcon className="size-4 text-violet-500" /> AI segment generator
            </span>
          }
          description="Describe the customers in plain English. The AI drafts the rules — you review the live count before saving."
          onClose={() => { setOpen(false); reset(); }}
        />
        <ModalBody className="space-y-4">
          {!aiOn ? (
            <div className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
              AI isn&apos;t configured. Add a model in <span className="font-medium text-foreground">Settings → AI</span> to use this.
            </div>
          ) : null}

          {!result ? (
            <div className="space-y-3">
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="e.g. VIP clinics that haven't ordered in 60 days"
                className="min-h-20 resize-y"
                disabled={!aiOn || loading}
              />
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setDescription(ex)}
                    disabled={!aiOn || loading}
                    className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground outline-none transition-colors hover:border-violet-400 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-1.5">
                <Label>Name</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="rounded-xl border bg-muted/20 p-3">
                <div className="mb-1 flex items-center justify-between">
                  <Badge variant="outline" className="capitalize">{result.category}</Badge>
                  <span className="text-sm font-medium tabular-nums">{formatNumber(result.count)} customers match</span>
                </div>
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground/80">Defined as:</span> {result.description}
                </p>
              </div>
              <Button type="button" variant="ghost" size="xs" onClick={reset} className="text-muted-foreground hover:text-foreground">
                <Undo2Icon className="size-3.5" /> Edit description
              </Button>
            </div>
          )}
        </ModalBody>

        <ModalFooter>
          {!result ? (
            <Button onClick={generate} disabled={!aiOn || loading || !description.trim()} className="gap-1">
              {loading ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SparklesIcon className="size-4" />} Generate
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => setOpen(false)} disabled={creating}>Cancel</Button>
              <Button onClick={create} disabled={creating} className="gap-1">
                {creating ? <LoaderCircleIcon className="size-4 animate-spin" /> : null} Create segment
              </Button>
            </>
          )}
        </ModalFooter>
      </Modal>
    </>
  );
}
