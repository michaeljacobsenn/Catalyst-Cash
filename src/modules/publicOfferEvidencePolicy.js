const PUBLIC_OFFERS_EVIDENCE_SLA_DAYS = 1;

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime());
}

function isHttpsUrl(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isPublicOfferEvidenceCurrent(offer, referenceDate = new Date()) {
  if (offer?.evidenceStatus !== "VERIFIED" || !isHttpsUrl(offer?.source)) return false;
  if (!isIsoDate(offer?.verifiedAt)) return false;
  const reference = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (!Number.isFinite(reference.getTime())) return false;
  const verified = new Date(`${offer.verifiedAt}T12:00:00.000Z`);
  const referenceDay = Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth(), reference.getUTCDate());
  const verifiedDay = Date.UTC(verified.getUTCFullYear(), verified.getUTCMonth(), verified.getUTCDate());
  const ageDays = Math.floor((referenceDay - verifiedDay) / 86_400_000);
  return ageDays >= 0 && ageDays <= PUBLIC_OFFERS_EVIDENCE_SLA_DAYS;
}
