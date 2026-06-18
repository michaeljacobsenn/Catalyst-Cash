const REFERRAL_CODE_PATTERN = /^CC-[A-Z0-9]{6}$/;

export function normalizeReferralCode(value: unknown): string | null {
  const normalized = String(value || "").trim().toUpperCase();
  return REFERRAL_CODE_PATTERN.test(normalized) ? normalized : null;
}

export function getReferralCodeFromUrl(rawUrl: unknown): string | null {
  try {
    const url = new URL(String(rawUrl || ""));
    const protocol = url.protocol.replace(/:$/, "").toLowerCase();
    const host = url.hostname.toLowerCase();
    const pathParts = url.pathname.split("/").filter(Boolean);
    const isWebUrl = protocol === "http" || protocol === "https";

    if (isWebUrl) {
      if (host !== "catalystcash.app" && host !== "www.catalystcash.app") return null;
      if (pathParts[0]?.toLowerCase() !== "ref") return null;
      return normalizeReferralCode(pathParts[1] || url.searchParams.get("code"));
    }

    if (protocol !== "catalystcash") return null;
    const route = (host || pathParts.shift() || "").toLowerCase();
    if (route !== "ref") return null;
    return normalizeReferralCode(pathParts[0] || url.searchParams.get("code"));
  } catch {
    return null;
  }
}
