export const PRO_PAYWALL_REQUEST_EVENT = "catalyst:pro-paywall-request";

export const PRO_PAYWALL_SOURCES = [
  "default",
  "dashboard",
  "audit",
  "history",
  "ledger",
  "renewals",
  "budget",
  "settings",
  "cardwizard",
  "rewards",
  "portfolio",
] as const;

export type ProPaywallSource = (typeof PRO_PAYWALL_SOURCES)[number];

export interface ProPaywallRequestDetail {
  source: ProPaywallSource;
}

export function normalizeProPaywallSource(source: unknown): ProPaywallSource {
  return PRO_PAYWALL_SOURCES.includes(source as ProPaywallSource)
    ? (source as ProPaywallSource)
    : "default";
}

export function requestProPaywall(source: ProPaywallSource = "default") {
  if (typeof window === "undefined") return false;
  const event = new CustomEvent<ProPaywallRequestDetail>(PRO_PAYWALL_REQUEST_EVENT, {
    cancelable: true,
    detail: { source: normalizeProPaywallSource(source) },
  });
  return !window.dispatchEvent(event);
}
