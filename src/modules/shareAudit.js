import { unlockBadge } from "./badges.js";
import { fmt } from "./format.js";
import { formatNextActionText } from "./utils/auditModel.js";

function buildAuditShareText(audit) {
  const parsed = audit?.parsed || {};
  return `Catalyst Cash\n${audit?.date || ""}\n${parsed.status || ""}\nNet Worth: ${parsed.netWorth != null ? fmt(parsed.netWorth) : "N/A"}\nMode: ${parsed.mode || ""}\n${formatNextActionText(parsed.structured?.nextAction)}`;
}

export async function shareAudit(audit) {
  const title = `Catalyst Cash ${audit?.date || "update"}`;
  const text = buildAuditShareText(audit);
  let completed = false;

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text });
      completed = true;
    } catch {
      return false;
    }
  } else if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    await navigator.clipboard.writeText(text);
    completed = true;
  }

  if (completed) await unlockBadge("shared_score");
  return completed;
}

export { buildAuditShareText };
