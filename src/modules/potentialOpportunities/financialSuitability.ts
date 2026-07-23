import type { AuditRecord, Card } from "../../types/index.js";
import type { CardSpendSuitability } from "./model.js";

const MAX_AUDIT_AGE_DAYS = 14;
const MAX_BALANCE_EVIDENCE_AGE_DAYS = 7;

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function visibleBalance(card: Card): number | null {
  const linkedBalanceManaged = Boolean(card._plaidAccountId && card._plaidManualFallback !== true);
  return linkedBalanceManaged ? finiteNumber(card._plaidBalance) : finiteNumber(card.balance);
}

function hasFreshVisibleBalanceEvidence(card: Card, referenceTime: number) {
  const linkedBalanceManaged = Boolean(card._plaidAccountId && card._plaidManualFallback !== true);
  const balance = linkedBalanceManaged ? finiteNumber(card._plaidBalance) : finiteNumber(card.balance);
  if (balance === null) return false;
  const observedAt = new Date(String(
    linkedBalanceManaged
      ? card._plaidBalanceObservedAt || card._plaidLastSync || ""
      : card.balanceObservedAt || ""
  )).getTime();
  if (!Number.isFinite(observedAt)) return false;
  const ageMs = referenceTime - observedAt;
  return ageMs >= -5 * 60 * 1000 && ageMs <= MAX_BALANCE_EVIDENCE_AGE_DAYS * 86_400_000;
}

export function deriveCardSpendSuitability({
  cards,
  currentAudit,
  referenceTime = new Date().toISOString(),
}: {
  cards?: Card[] | null;
  currentAudit?: AuditRecord | null;
  referenceTime?: string;
}): CardSpendSuitability {
  if (!currentAudit?.parsed || currentAudit.parsed.mode !== "FULL") return "unknown";

  const auditTime = new Date(String(currentAudit.ts || currentAudit.date || "")).getTime();
  const now = new Date(referenceTime).getTime();
  if (
    !Number.isFinite(auditTime) ||
    !Number.isFinite(now) ||
    auditTime > now + 5 * 60 * 1000 ||
    now - auditTime > MAX_AUDIT_AGE_DAYS * 86_400_000
  ) {
    return "unknown";
  }

  const riskFlags = currentAudit.parsed.consistency?.nativeRiskFlags;
  if (!Array.isArray(riskFlags)) return "unknown";
  // Every native audit flag represents a detected financial risk. Treat new
  // engine flags as unsafe by default so a future risk cannot accidentally
  // enable welcome-bonus spend guidance before this gate is updated.
  if (riskFlags.some((flag) => String(flag || "").trim())) {
    return "unsafe";
  }

  const activeCards = (Array.isArray(cards) ? cards : []).filter((card) => !card?.isCancelled);
  if (activeCards.length === 0) return "unknown";

  let hasUnknownBalance = false;
  for (const card of activeCards) {
    if (!hasFreshVisibleBalanceEvidence(card, now)) {
      hasUnknownBalance = true;
      continue;
    }
    const balance = visibleBalance(card);
    if (balance === null) {
      hasUnknownBalance = true;
      continue;
    }
    if (balance > 0) {
      const apr = finiteNumber(card.apr);
      return apr !== null && apr > 0 ? "unsafe" : "unknown";
    }
  }

  return hasUnknownBalance ? "unknown" : "safe";
}
