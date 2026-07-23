import type {
  SubscriptionSavingsOutcomeKind,
  SubscriptionSavingsVerificationSource,
  SubscriptionSavingsVerificationStatus,
} from "./subscriptionSavingsOutcomes.js";

const MAX_VERIFIED_CENTS = 100_000_000_000;
const MAX_FUTURE_TIMESTAMP_SKEW_MS = 5 * 60 * 1000;

export interface VerifySubscriptionSavingsOutcomeInput {
  kind: SubscriptionSavingsOutcomeKind;
  renewalId: string;
  status: Extract<SubscriptionSavingsVerificationStatus, "user_attested" | "ledger_verified">;
  verifiedCents: number;
  verifiedAt?: number | string;
  source: Exclude<SubscriptionSavingsVerificationSource, "manual_reversal">;
  evidenceId: string;
  calculationPolicyVersion: string;
}

export interface NormalizedSubscriptionSavingsVerificationInput {
  kind: SubscriptionSavingsOutcomeKind;
  renewalId: string;
  status: Extract<SubscriptionSavingsVerificationStatus, "user_attested" | "ledger_verified">;
  verifiedCents: number;
  verifiedAt: number;
  source: Exclude<SubscriptionSavingsVerificationSource, "manual_reversal" | "ledger_absence_window">;
  evidenceId: string;
  calculationPolicyVersion: string;
}

function opaque(value: unknown, maximum = 160) {
  const text = String(value || "").trim().slice(0, maximum);
  return /^[A-Za-z0-9:_-]+$/.test(text) ? text : "";
}

export function normalizeSubscriptionSavingsVerificationInput(
  value: VerifySubscriptionSavingsOutcomeInput
): NormalizedSubscriptionSavingsVerificationInput | null {
  const kind = value.kind === "cancelled" || value.kind === "negotiated" ? value.kind : null;
  const renewalId = String(value.renewalId || "").trim().slice(0, 120);
  const verifiedCents = Math.round(Number(value.verifiedCents));
  const verifiedAt = value.verifiedAt === undefined ? Date.now() : Date.parse(String(value.verifiedAt));
  const evidenceId = opaque(value.evidenceId);
  const calculationPolicyVersion = opaque(value.calculationPolicyVersion, 80);
  const source = value.source === "ledger_transaction" ||
    value.source === "issuer_statement" ||
    value.source === "user_attestation"
    ? value.source
    : null;
  if (
    !kind || !renewalId || !Number.isSafeInteger(verifiedCents) || verifiedCents <= 0 ||
    verifiedCents > MAX_VERIFIED_CENTS || !Number.isFinite(verifiedAt) || verifiedAt <= 0 ||
    verifiedAt > Date.now() + MAX_FUTURE_TIMESTAMP_SKEW_MS || !source || !evidenceId ||
    !calculationPolicyVersion ||
    (value.status !== "user_attested" && value.status !== "ledger_verified") ||
    (value.status === "user_attested" && source !== "user_attestation") ||
    (value.status === "ledger_verified" && source !== "ledger_transaction" && source !== "issuer_statement")
  ) return null;
  return {
    kind,
    renewalId,
    status: value.status,
    verifiedCents,
    verifiedAt,
    source,
    evidenceId,
    calculationPolicyVersion,
  };
}
