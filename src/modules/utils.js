import { fmt } from "./format.js";
import { formatNextActionText } from "./utils/auditModel.js";

export {
  advanceExpiredDate,
  fmt,
  fmtDate,
  fmtLongDate,
  fmtMoney,
  parseCurrency,
  stripPaycheckParens,
} from "./format.js";
export { db, FaceId, PdfViewer } from "./utils/platform.js";
export {
  buildDegradedParsedAudit,
  detectAuditDrift,
  extractDashboardMetrics,
  parseAudit,
  parseJSON,
  validateParsedAuditConsistency,
} from "./auditParsing.js";

export async function shareAudit(audit) {
  const p = audit.parsed;
  const t = `Catalyst Cash\n${audit.date}\n${p.status}\nNet Worth: ${p.netWorth != null ? fmt(p.netWorth) : "N/A"}\nMode: ${p.mode}\n${formatNextActionText(p.structured?.nextAction)}`;
  if (navigator.share)
    try {
      await navigator.share({ title: `Catalyst Cash ${audit.date}`, text: t });
    } catch {
      // User cancellation is expected; clipboard fallback handles share unavailability.
    }
  else await navigator.clipboard?.writeText(t);
}

// ═══════════════════════════════════════════════════════════════
// HASHING UTILITY — Fast string fingerprinting for diff detection
// ═══════════════════════════════════════════════════════════════
export const cyrb53 = (str, seed = 0) => {
  let h1 = 0xdeadbeef ^ seed,
    h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) {
    ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};
