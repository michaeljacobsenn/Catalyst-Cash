import type { Renewal } from "../../types/index.js";
import {
  getProjectedAnnualSubscriptionSavingsCents,
  resolveSavingsOutcomeRenewal,
} from "../subscriptionSavingsRealization.js";
import { compactCurrency } from "./format.js";
import type {
  ExplicitSavingsOutcome,
  ValueProofLineItem,
  ValueProofPeriod,
} from "./types.js";

function cleanCents(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function parseDateMs(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isInPeriod(ts: number | null, period: ValueProofPeriod, referenceDate: Date) {
  if (period === "all_time") return true;
  if (!Number.isFinite(ts || NaN)) return false;
  const yearStart = new Date(referenceDate.getFullYear(), 0, 1).getTime();
  return Number(ts) >= yearStart && Number(ts) <= referenceDate.getTime();
}

function isActiveTrackedRenewal(renewal: Renewal | null | undefined) {
  return Boolean(
    renewal &&
      !renewal.isCancelled &&
      renewal.status !== "cancelled" &&
      !renewal.archivedAt &&
      !renewal.isExpired
  );
}

function outcomeLabel(outcome: ExplicitSavingsOutcome, renewal?: Renewal | null) {
  const label = String(outcome.label || renewal?.name || "").trim();
  return label || "Cancelled subscription";
}

export function buildExplicitSavingsOutcomeLines({
  outcomes,
  trackedRenewals,
  period,
  referenceDate,
}: {
  outcomes: ExplicitSavingsOutcome[];
  trackedRenewals: Renewal[];
  period: ValueProofPeriod;
  referenceDate: Date;
}) {
  const counted: ValueProofLineItem[] = [];
  const uncounted: ValueProofLineItem[] = [];

  for (const outcome of outcomes) {
    const beforeCents = cleanCents(Number(outcome.beforeCents));
    const afterCents = cleanCents(Number(outcome.afterCents));
    const annualDeltaCents = cleanCents(beforeCents - afterCents);
    if (annualDeltaCents <= 0) continue;

    const ts = parseDateMs(outcome.ts);
    const verificationStatus = String(outcome.verificationStatus || "action_recorded");
    const verifiedAt = parseDateMs(outcome.verifiedAt);
    const verifiedCents = Math.round(Number(outcome.verifiedCents));
    const endedAt = parseDateMs(outcome.endedAt);
    const trackedRenewal = resolveSavingsOutcomeRenewal(outcome, trackedRenewals);
    const identity = `${outcome.renewalId || outcome.kind}:${ts || annualDeltaCents}`;
    const recognitionAt = verificationStatus === "ledger_verified" || verificationStatus === "user_attested"
      ? verifiedAt
      : verificationStatus === "reversed"
        ? parseDateMs(outcome.reversedAt)
        : ts;
    if (!isInPeriod(recognitionAt, period, referenceDate)) continue;

    if (!endedAt && outcome.kind === "cancelled" && isActiveTrackedRenewal(trackedRenewal)) {
      uncounted.push({
        id: `outcome:uncounted:${identity}`,
        component: "renewal_savings",
        kind: "found",
        cents: annualDeltaCents,
        label: outcomeLabel(outcome, trackedRenewal),
        detail: "Subscription is active again; savings outcome needs an ended date",
        source: "Savings outcome provider",
        ...(recognitionAt ? { ts: recognitionAt } : {}),
        valueStatus: "reversed",
      });
      continue;
    }

    if (
      verificationStatus !== "ledger_verified" ||
      !Number.isFinite(verifiedCents) ||
      verifiedCents <= 0
    ) {
      const detail = verificationStatus === "reversed"
        ? "Previously recorded savings were reversed"
        : verificationStatus === "user_attested"
          ? "User-confirmed savings await independent ledger verification"
          : "Action recorded; projected savings await ledger verification";
      uncounted.push({
        id: `outcome:pending:${identity}`,
        component: "renewal_savings",
        kind: "found",
        cents: Math.max(
          0,
          verificationStatus === "user_attested" && Number.isFinite(verifiedCents)
            ? verifiedCents
            : getProjectedAnnualSubscriptionSavingsCents(outcome)
        ),
        label: outcomeLabel(outcome, trackedRenewal),
        detail,
        source: "Savings outcome provider",
        ...(recognitionAt ? { ts: recognitionAt } : {}),
        valueStatus: verificationStatus === "reversed"
          ? "reversed"
          : verificationStatus === "user_attested"
            ? "user_attested"
            : "projected",
      });
      continue;
    }

    counted.push({
      id: `outcome:${outcome.renewalId || outcome.kind}:${ts || verifiedCents}`,
      component: "renewal_savings",
      kind: "found",
      cents: verifiedCents,
      label: outcomeLabel(outcome, trackedRenewal),
      detail: `${compactCurrency(verifiedCents)} verified from matched ledger evidence`,
      source: outcome.verificationSource === "issuer_statement" ? "Issuer statement" : "Matched ledger evidence",
      ...(verifiedAt ? { ts: verifiedAt } : {}),
      valueStatus: "evidence_verified",
    });
  }

  return { counted, uncounted };
}
