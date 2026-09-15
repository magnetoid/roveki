"use client";

import { useEffect, useState } from "react";
import type { CampaignChannel } from "@/lib/campaigns/types";

/**
 * How many people this campaign would actually reach.
 *
 * Segment mode counts the reachable contacts in the chosen segment on this
 * channel; resend mode counts the source campaign's non-openers, keyed by the
 * sentinel -1 because there is no segment behind it.
 *
 * `suppressed` is null rather than 0 when the route did not compute one: "none
 * suppressed" and "not counted" are different answers, and rendering the second
 * as the first understates who is being left out.
 */
export interface AudienceCount {
  segmentId: number;
  total: number;
  reachable: number;
  suppressed: number | null;
}

export function useAudienceEstimate(input: {
  isResend: boolean;
  sourceCampaignId: number | null;
  segmentId: number | null;
  channel: CampaignChannel;
}): AudienceCount | null {
  const { isResend, sourceCampaignId, segmentId, channel } = input;
  const [estimate, setEstimate] = useState<AudienceCount | null>(null);

  useEffect(() => {
    const url = isResend
      ? sourceCampaignId
        ? `/api/campaigns/estimate?source=${sourceCampaignId}`
        : null
      : segmentId
        ? `/api/campaigns/estimate?segmentId=${segmentId}&channel=${channel}`
        : null;
    if (!url) return;
    const key = isResend ? -1 : segmentId!;
    let cancelled = false;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { total: number; reachable: number; suppressed?: number } | null) => {
        if (!cancelled && d)
          setEstimate({ segmentId: key, total: d.total, reachable: d.reachable, suppressed: d.suppressed ?? null });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [segmentId, channel, isResend, sourceCampaignId]);

  // Only ever hand back an estimate that matches the CURRENT audience. A stale
  // count beside a changed segment is a number the operator would act on.
  return estimate && estimate.segmentId === (isResend ? -1 : segmentId) ? estimate : null;
}
