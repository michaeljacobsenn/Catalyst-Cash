const REMOTE_CARD_ART_PREFIX = "/img/card-art/";

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function validateCardArtPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  return Object.entries(payload).every(([cardKey, entry]) => {
    if (typeof cardKey !== "string" || !cardKey.trim()) return false;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    return (
      typeof entry.slug === "string" &&
      /^[a-z0-9-]{3,120}$/.test(entry.slug) &&
      typeof entry.path === "string" &&
      entry.path.startsWith(REMOTE_CARD_ART_PREFIX) &&
      entry.path.endsWith(".webp") &&
      (entry.retinaPath == null || (typeof entry.retinaPath === "string" && entry.retinaPath.startsWith(REMOTE_CARD_ART_PREFIX) && entry.retinaPath.endsWith(".webp"))) &&
      typeof entry.bundled === "boolean" &&
      typeof entry.aspect === "number" &&
      Number.isFinite(entry.aspect) &&
      entry.aspect > 0 &&
      (entry.orientation === "landscape" || entry.orientation === "portrait") &&
      typeof entry.accent === "string" &&
      /^#[0-9a-f]{6}$/i.test(entry.accent) &&
      typeof entry.source === "string" &&
      isHttpsUrl(entry.source) &&
      typeof entry.sourcedAt === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(entry.sourcedAt)
    );
  });
}

export async function injectCardArtPayload(payload) {
  const { injectOTACardArt } = await import("./index");
  return injectOTACardArt(payload);
}
