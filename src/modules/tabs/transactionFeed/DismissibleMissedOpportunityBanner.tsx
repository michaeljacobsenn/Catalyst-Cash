import { useState } from "react";

import {
  createMissedOpportunityDismissal,
  readMissedOpportunityDismissal,
  shouldShowMissedOpportunity,
  writeMissedOpportunityDismissal,
} from "./missedOpportunityDismissal.js";
import { MissedOpportunityBanner } from "./StatsHeader.js";
import type { MissedOpportunitySummary } from "./types.js";

interface DismissibleMissedOpportunityBannerProps {
  summary: MissedOpportunitySummary;
}

export function DismissibleMissedOpportunityBanner({
  summary,
}: DismissibleMissedOpportunityBannerProps) {
  const [dismissal, setDismissal] = useState(readMissedOpportunityDismissal);
  if (!shouldShowMissedOpportunity(summary, dismissal)) return null;

  return (
    <MissedOpportunityBanner
      summary={summary}
      onDismiss={() => {
        const nextDismissal = createMissedOpportunityDismissal(summary);
        writeMissedOpportunityDismissal(nextDismissal);
        setDismissal(nextDismissal);
      }}
    />
  );
}

export default DismissibleMissedOpportunityBanner;
