import { isCheckFresh } from "../../../../shared/catalogRowFreshness.js";
import { getDecisionRowCheck, getDecisionRowWindowDays } from "../../../../shared/recordCurrentnessRuntime.js";

type CancellationLinks = Record<string, string>;

/** A daily catalog confirms links one by one, so only those still inside their window are offered. */
export function freshCancellationLinks(links: CancellationLinks): CancellationLinks {
  const windowDays = getDecisionRowWindowDays("CANCELLATION_LINKS");
  return Object.fromEntries(Object.entries(links).filter(([alias]) => {
    const checkedAt = getDecisionRowCheck("CANCELLATION_LINKS", alias);
    return checkedAt === undefined || isCheckFresh("CANCELLATION_LINKS", checkedAt, undefined, windowDays);
  }));
}

/** The day this link was last checked, or null when none is recorded. */
export function cancellationLinkCheckedAt(links: CancellationLinks, url: string | null): string | null {
  if (!url) return null;
  const checks = Object.entries(links)
    .filter(([, candidate]) => candidate === url)
    .map(([alias]) => getDecisionRowCheck("CANCELLATION_LINKS", alias))
    .filter((checkedAt): checkedAt is string => typeof checkedAt === "string");
  return checks.sort()[0]?.slice(0, 10) ?? null;
}

function normalizeCancellationIdentity(value: unknown): string {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** The one link that best matches a subscription's name, or null when none or several match equally. */
export function matchCancellationLink(links: CancellationLinks, itemName: string | undefined): string | null {
  const normalizedInput = normalizeCancellationIdentity(itemName);
  if (!normalizedInput) return null;
  const paddedInput = ` ${normalizedInput} `;
  const matches = new Map<string, number>();

  for (const [key, url] of Object.entries(links)) {
    if (!url) continue;
    const normalizedKey = normalizeCancellationIdentity(key);
    if (!normalizedKey || !paddedInput.includes(` ${normalizedKey} `)) continue;
    matches.set(url, Math.max(matches.get(url) || 0, normalizedKey.length));
  }
  if (matches.size === 0) return null;
  const ranked = [...matches.entries()].sort((left, right) => right[1] - left[1]);
  const longest = ranked[0]?.[1] || 0;
  const finalists = ranked.filter(([, length]) => length === longest);
  return finalists.length === 1 ? finalists[0]?.[0] ?? null : null;
}
