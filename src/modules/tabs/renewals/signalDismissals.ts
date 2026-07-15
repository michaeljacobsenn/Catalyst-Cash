export const RENEWAL_SIGNAL_DISMISSAL_KEY = "cashflow-renewal-signal-dismissals-v1";
export const MAX_RENEWAL_SIGNAL_DISMISSALS = 100;

function resolveStorage(storage?: Storage | null) {
  if (storage !== undefined) return storage;
  return typeof window === "undefined" ? null : window.localStorage;
}

function normalizeSignalId(value: unknown) {
  const id = String(value || "").trim();
  return id && id.length <= 120 ? id : null;
}

export function readRenewalSignalDismissals(storage?: Storage | null): Record<string, boolean> {
  try {
    const raw = resolveStorage(storage)?.getItem(RENEWAL_SIGNAL_DISMISSAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return {};
    return Object.fromEntries(
      parsed
        .map(normalizeSignalId)
        .filter(Boolean)
        .slice(-MAX_RENEWAL_SIGNAL_DISMISSALS)
        .map((id) => [id, true])
    );
  } catch {
    return {};
  }
}

export function writeRenewalSignalDismissals(
  dismissals: Record<string, boolean>,
  storage?: Storage | null
) {
  try {
    const ids = Object.keys(dismissals)
      .filter((id) => dismissals[id])
      .map(normalizeSignalId)
      .filter(Boolean)
      .slice(-MAX_RENEWAL_SIGNAL_DISMISSALS);
    resolveStorage(storage)?.setItem(RENEWAL_SIGNAL_DISMISSAL_KEY, JSON.stringify(ids));
  } catch {
    // Dismissal is a convenience; storage failures should not break Cash Flow.
  }
}

export function getRenewalSignalDismissalId(
  signal: { id?: string | null; canonicalMerchantKey?: string | null; providerName?: string | null },
  kind: string
) {
  return normalizeSignalId(signal.id) || `${kind}:${normalizeSignalId(signal.canonicalMerchantKey || signal.providerName) || "unknown"}`;
}
