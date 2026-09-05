// The provenance of a card's annual fee. It lives here rather than in index.ts
// because Renewal is its principal consumer; index.ts re-exports it so every
// existing import path keeps working, and this module no longer has to import
// back from the barrel that imports it.
export type AnnualFeeSource = "user_confirmed" | "record_bound" | "legacy_unknown";

export interface Renewal {
  id?: string;
  linkedCardId?: string;
  linkedCardAF?: string;
  cardName?: string;
  name: string;
  amount: number;
  interval: number;
  intervalUnit: string;
  cadence?: string;
  source?: string;
  currencyCode?: string;
  annualFeeSource?: AnnualFeeSource;
  chargedTo?: string;
  chargedToId?: string;
  chargedToType?: string;
  nextDue?: string;
  category?: string;
  isCardAF?: boolean;
  isAnnualFee?: boolean;
  isWaived?: boolean;
  isCancelled?: boolean;
  cancelledAt?: string;
  negotiatedAt?: string;
  savingsOutcomeKind?: "negotiated";
  status?: "active" | "skipped" | "cancelled" | "paused";
  expectedChargeReview?: {
    expectedDate: string;
    outcome: "waived" | "still_expected";
    reviewedAt: string;
    reviewedOn?: string;
  };
  skipDate?: string;
  skippedAt?: string;
  pausedAt?: string;
  pausedUntil?: string;
  originalRenewalDate?: string;
  nextActiveRenewalDate?: string;
  startedAt?: string;
  introPrice?: number;
  introEndsAt?: string;
  introCycles?: number;
  freeTrial?: boolean;
  priceHistory?: Array<{
    amount: number;
    effectiveAt: string;
    source?: "manual" | "intro_step_up" | "detected";
  }>;
  stackParentId?: string;
  stackParentMerchant?: string;
  stackParentName?: string;
  customStackId?: string;
  customStackName?: string;
  customStackCreatedAt?: string;
  customStackIcon?: string;
  customStackColor?: string | undefined;
  stackChildStatus?: "identified" | "unidentified";
  stackReviewRequired?: boolean;
  archivedAt?: string;
  originalIndex?: number;
  isExpired?: boolean;
}
