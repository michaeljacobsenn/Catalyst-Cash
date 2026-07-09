export const NET_WORTH_SNAPSHOTS_KEY = "networth-snapshots";
export const NET_WORTH_SNAPSHOT_LIMIT = 500;

export interface NetWorthSnapshot {
  ts: string;
  date: string;
  netWorth: number;
  assets: number;
  debts: number;
  cash: number;
  investments: number;
  loyaltyPointsEstimate: number;
  source: "audit";
}

interface NetWorthSnapshotInput {
  ts: string | number;
  date: string;
  parsedNetWorth?: unknown;
  checking?: unknown;
  vault?: unknown;
  cash?: unknown;
  investments?: unknown;
  debts?: unknown;
  assets?: unknown;
  loyaltyPointsEstimate?: unknown;
}

interface AppendNetWorthSnapshotOptions {
  maxPoints?: number;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const parsed = Number(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function money(value: unknown): number {
  return toFiniteNumber(value) ?? 0;
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizeSnapshot(value: unknown): NetWorthSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const snapshot = value as Partial<NetWorthSnapshot>;
  const ts = String(snapshot.ts || "").trim();
  const date = String(snapshot.date || "").trim();
  const netWorth = toFiniteNumber(snapshot.netWorth);
  if (!ts || !date || netWorth == null) return null;
  return {
    ts,
    date,
    netWorth: roundMoney(netWorth),
    assets: roundMoney(money(snapshot.assets)),
    debts: roundMoney(money(snapshot.debts)),
    cash: roundMoney(money(snapshot.cash)),
    investments: roundMoney(money(snapshot.investments)),
    loyaltyPointsEstimate: roundMoney(money(snapshot.loyaltyPointsEstimate)),
    source: "audit",
  };
}

export function shouldCaptureNetWorthSnapshot(isTestAudit: boolean): boolean {
  return !isTestAudit;
}

export function buildNetWorthSnapshot({
  ts,
  date,
  parsedNetWorth,
  checking,
  vault,
  cash,
  investments,
  debts,
  assets,
  loyaltyPointsEstimate,
}: NetWorthSnapshotInput): NetWorthSnapshot {
  const normalizedCash = cash == null ? money(checking) + money(vault) : money(cash);
  const normalizedInvestments = money(investments);
  const normalizedDebts = money(debts);
  const normalizedLoyaltyPointsEstimate = money(loyaltyPointsEstimate);
  const normalizedAssets = (assets == null ? normalizedCash + normalizedInvestments : money(assets)) + normalizedLoyaltyPointsEstimate;
  const preferredNetWorth = toFiniteNumber(parsedNetWorth);
  const netWorth = preferredNetWorth == null
    ? normalizedAssets - normalizedDebts
    : preferredNetWorth + normalizedLoyaltyPointsEstimate;

  return {
    ts: String(ts),
    date,
    netWorth: roundMoney(netWorth),
    assets: roundMoney(normalizedAssets),
    debts: roundMoney(normalizedDebts),
    cash: roundMoney(normalizedCash),
    investments: roundMoney(normalizedInvestments),
    loyaltyPointsEstimate: roundMoney(normalizedLoyaltyPointsEstimate),
    source: "audit",
  };
}

export function appendNetWorthSnapshot(
  existing: unknown,
  snapshot: NetWorthSnapshot,
  { maxPoints = NET_WORTH_SNAPSHOT_LIMIT }: AppendNetWorthSnapshotOptions = {}
): NetWorthSnapshot[] {
  const limit = Math.max(1, Math.floor(Number(maxPoints) || NET_WORTH_SNAPSHOT_LIMIT));
  const normalizedExisting = (Array.isArray(existing) ? existing : [])
    .map(normalizeSnapshot)
    .filter((item): item is NetWorthSnapshot => Boolean(item));
  const normalizedSnapshot = normalizeSnapshot(snapshot);
  if (!normalizedSnapshot) return normalizedExisting.slice(-limit);

  const unchangedSameDay = normalizedExisting.some(
    (item) => item.date === normalizedSnapshot.date && item.netWorth === normalizedSnapshot.netWorth
  );
  if (unchangedSameDay) return normalizedExisting.slice(-limit);

  return [...normalizedExisting, normalizedSnapshot].slice(-limit);
}
