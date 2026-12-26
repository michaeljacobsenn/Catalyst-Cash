/**
 * Short notices the backend can show without an app release: an outage, a delayed update.
 *
 * Plain text only, and every notice has an end, so one that is forgotten disappears by itself.
 * The Worker and the app apply the same rules.
 */
const MAX_NOTICES = 3;
const MAX_NOTICE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function plainText(value, maxLength) {
  if (typeof value !== "string") return "";
  const text = Array.from(value, (char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char))
    .join("").replace(/\s+/g, " ").trim();
  return text.length <= maxLength ? text : "";
}

function instant(value) {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}

/** The well-formed notices in `value`. Anything malformed is dropped on its own. */
export function sanitizeServiceNotices(value) {
  if (!Array.isArray(value)) return [];
  const notices = new Map();
  for (const entry of value) {
    const id = typeof entry?.id === "string" && /^[a-z0-9-]{1,60}$/.test(entry.id) ? entry.id : "";
    const title = plainText(entry?.title, 64);
    const body = plainText(entry?.body, 220);
    const starts = instant(entry?.startsAt);
    const ends = instant(entry?.endsAt);
    if (!id || notices.has(id) || !title || !body || starts == null || ends == null) continue;
    if (ends <= starts || ends - starts > MAX_NOTICE_DAYS * DAY_MS) continue;
    notices.set(id, { id, title, body, startsAt: entry.startsAt, endsAt: entry.endsAt });
    if (notices.size === MAX_NOTICES) break;
  }
  return [...notices.values()];
}

/** The notices in force at `now`. */
export function activeServiceNotices(notices, now = Date.now()) {
  return sanitizeServiceNotices(notices)
    .filter((notice) => Date.parse(notice.startsAt) <= now && now < Date.parse(notice.endsAt));
}
