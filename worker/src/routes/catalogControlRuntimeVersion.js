// The running Worker version as Cloudflare reports it (the CF_VERSION_METADATA binding), normalised for
// the catalog-control status: a v1-5 UUID id, an optional printable tag of at most 128 characters, and a
// canonical UTC timestamp (sub-millisecond digits truncated); anything else is null.
import { isPlainRecord } from "./catalogControlValidation.js";

const WORKER_VERSION_ID_PATTERN =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function hasUnsafeControlCharacter(value) {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint <= 31 || codePoint === 127;
  });
}

function normalizeCloudflareVersionTimestamp(value) {
  if (typeof value !== "string") return null;
  const match =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/u.exec(value);
  if (!match) return null;
  const fraction = (match[2] || "").padEnd(9, "0");
  const timestamp = match[1] + "." + fraction.slice(0, 3) + "Z";
  const timestampMs = Date.parse(timestamp);
  return Number.isFinite(timestampMs)
    && new Date(timestampMs).toISOString() === timestamp
    ? timestamp
    : null;
}

export function normalizeCatalogControlRuntimeVersion(value) {
  if (!isPlainRecord(value)) return null;
  const id = String(value.id || "").trim().toLowerCase();
  const tag = value.tag === undefined || value.tag === null || value.tag === ""
    ? null
    : String(value.tag);
  const timestamp = normalizeCloudflareVersionTimestamp(value.timestamp);
  if (
    !WORKER_VERSION_ID_PATTERN.test(id) ||
    (tag !== null && (tag.length < 1 || tag.length > 128 || hasUnsafeControlCharacter(tag))) ||
    timestamp === null
  ) {
    return null;
  }
  return Object.freeze({
    id,
    tag,
    timestamp,
  });
}
