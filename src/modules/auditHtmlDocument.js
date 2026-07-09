import { extractDashboardMetrics } from "./auditExportMetrics.js";
import { getAuditMissedRewardsExportItems } from "./auditMissedRewards.js";
import { summarizeNextActionForExport } from "./utils/auditModel.js";
import { fmt } from "./utils/formatting.js";

function normalizeExportValue(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((entry) => normalizeExportValue(entry)).filter(Boolean).join(" | ");
  if (typeof value === "object") {
    if (typeof value.title === "string" || typeof value.detail === "string") {
      return [value.title, value.detail, value.amount].filter(Boolean).join(" | ");
    }
    if (typeof value.level === "string") {
      return `[${String(value.level).toUpperCase()}] ${[value.title, value.detail].filter(Boolean).join(": ")}`;
    }
    if (typeof value.status === "string") {
      return [value.title, value.subtitle, value.status].filter(Boolean).join(" | ");
    }
    if (typeof value.item === "string") {
      return [value.date, value.item, value.amount].filter(Boolean).join(" | ");
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function normalizeList(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((entry) => normalizeExportValue(entry)).filter(Boolean);
  const normalized = normalizeExportValue(value);
  return normalized ? [normalized] : [];
}

function htmlEscape(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAuditModeLabel(value) {
  const raw = String(value || "Standard").trim();
  if (!raw) return "Standard Review";
  const label = raw
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\bcfo\b/g, "CFO")
    .replace(/\b\w/g, (character) => character.toUpperCase());
  return `${label} Review`;
}

export function buildAuditHtmlDocument(audit, dateStr) {
  const parsed = audit?.parsed || {};
  const metrics = extractDashboardMetrics(parsed);
  const safeDateStr = htmlEscape(dateStr);
  const statusColor = parsed.status === "GREEN" ? "#29956A" : parsed.status === "YELLOW" ? "#B67E3B" : parsed.status === "RED" ? "#CC5764" : "#7B69D8";
  const bgStatus = parsed.status === "GREEN" ? "#EEF8F4" : parsed.status === "YELLOW" ? "#FFF8ED" : parsed.status === "RED" ? "#FFF3F5" : "#F5F3FF";
  const summary = [
    parsed?.healthScore?.summary,
    summarizeNextActionForExport(parsed?.structured?.nextAction),
    ...normalizeList(parsed?.alertsCard).slice(0, 2),
  ].filter(Boolean).join(" ");

  const header = `
    <div style="height: 10px; background: linear-gradient(135deg,#7B69D8,#29956A); border-radius: 999px; margin-bottom: 30px;"></div>
    <div style="display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; border-bottom: 1px solid #DAE1EB; padding-bottom: 24px; margin-bottom: 26px;">
      <div style="display: flex; gap: 16px; align-items: flex-start;">
        <img src="/icon-192.png" alt="Catalyst Cash" style="width: 54px; height: 54px; border-radius: 14px; flex: 0 0 auto;" />
        <div>
          <h1 style="font-size: 30px; line-height: 1.05; font-weight: 850; color: #161C26; margin: 0 0 8px 0; letter-spacing: 0;">Catalyst Cash Financial Audit</h1>
          <p style="font-size: 13px; color: #556275; font-weight: 700; margin: 0;">Decision-ready record for CPA, advisor, or household review</p>
          <p style="font-size: 12px; color: #778398; margin: 8px 0 0 0;">${htmlEscape(formatAuditModeLabel(parsed.mode))}</p>
        </div>
      </div>
      <div style="min-width: 150px; text-align: right;">
        <div style="font-size: 11px; color: #778398; font-weight: 800; text-transform: uppercase;">Date executed</div>
        <div style="font-size: 14px; color: #223043; font-weight: 800; margin-top: 4px;">${safeDateStr}</div>
      </div>
    </div>
  `;

  const hero = `
    <div style="display: flex; gap: 14px; margin-bottom: 30px;">
      <div style="flex: 1; padding: 18px; background-color: #F6F8FC; border: 1px solid #DAE1EB; border-radius: 10px;">
        <div style="font-size: 11px; font-weight: 800; color: #778398; text-transform: uppercase; margin-bottom: 9px;">Net Worth Estimate</div>
        <div style="font-size: 30px; font-weight: 850; color: #161C26; line-height: 1.05;">${parsed.netWorth != null ? fmt(parsed.netWorth) : "—"}</div>
      </div>
      <div style="flex: 1; padding: 18px; background-color: ${bgStatus}; border: 1px solid ${statusColor}; border-radius: 10px;">
        <div style="font-size: 11px; font-weight: 800; color: ${statusColor}; text-transform: uppercase; margin-bottom: 9px;">Audit Status</div>
        <div style="font-size: 24px; font-weight: 850; color: ${statusColor}; line-height: 1.1;">${htmlEscape(parsed.status || "Review")}</div>
      </div>
      <div style="flex: 1; padding: 18px; background-color: #F6F8FC; border: 1px solid #DAE1EB; border-radius: 10px;">
        <div style="font-size: 11px; font-weight: 800; color: #778398; text-transform: uppercase; margin-bottom: 9px;">Review Type</div>
        <div style="font-size: 20px; font-weight: 850; color: #161C26; line-height: 1.1;">${htmlEscape(formatAuditModeLabel(parsed.mode))}</div>
      </div>
    </div>
  `;

  const metricRows = [
    ["Checking", metrics.checking != null ? fmt(metrics.checking) : "—"],
    ["Vault", metrics.vault != null ? fmt(metrics.vault) : "—"],
    ["Pending", metrics.pending != null ? fmt(metrics.pending) : "—"],
    ["Debts", metrics.debts != null ? fmt(metrics.debts) : "—"],
    ["Available", metrics.available != null ? fmt(metrics.available) : "—"],
    ["Health Score", parsed?.healthScore?.score != null ? String(parsed.healthScore.score) : "—"],
  ]
    .map(([label, value]) => `<tr><td style="padding: 10px 12px; border-bottom: 1px solid #EAEFF5; color: #778398; font-size: 13px;">${htmlEscape(label)}</td><td style="padding: 10px 12px; border-bottom: 1px solid #EAEFF5; color: #223043; font-weight: 750; font-size: 13px;">${htmlEscape(value)}</td></tr>`)
    .join("");

  const listSections = [
    ["Watch Items", normalizeList(parsed?.alertsCard)],
    ["Weekly Moves", normalizeList(parsed?.weeklyMoves)],
    ["Missed Rewards", getAuditMissedRewardsExportItems(parsed)],
    ["Risk Flags", normalizeList(parsed?.structured?.riskFlags || parsed?.degraded?.riskFlags)],
    ["Priority Actions", normalizeList((parsed?.moveItems || []).map((item) => item?.text || ""))],
  ]
    .filter(([, items]) => items.length > 0)
    .map(
      ([title, items]) => `
        <div style="margin-top: 24px;">
          <h3 style="font-size: 15px; font-weight: 800; color: #223043; margin: 0 0 10px 0;">${htmlEscape(title)}</h3>
          <ul style="margin: 0; padding-left: 20px; color: #556275; line-height: 1.6; font-size: 14px;">
            ${items.map((item) => `<li>${htmlEscape(item)}</li>`).join("")}
          </ul>
        </div>
      `
    )
    .join("");

  const content = `
    <h2 style="font-size: 18px; font-weight: 850; color: #223043; border-bottom: 1px solid #DAE1EB; padding-bottom: 9px; margin: 0 0 16px 0;">Executive Summary</h2>
    <div style="background-color: #FAFBFE; padding: 20px 22px; border-radius: 10px; border: 1px solid #DAE1EB; border-left: 6px solid #0F9488; margin-bottom: 30px;">
      <p style="white-space: pre-wrap; font-size: 14px; line-height: 1.65; color: #556275; margin: 0;">${htmlEscape(summary || "No executive summary was available for this audit.")}</p>
    </div>
    <h2 style="font-size: 18px; font-weight: 850; color: #223043; border-bottom: 1px solid #DAE1EB; padding-bottom: 9px; margin: 0 0 16px 0;">Financial Snapshot</h2>
    <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px; border: 1px solid #DAE1EB; border-radius: 10px; overflow: hidden;">
      <tbody>${metricRows}</tbody>
    </table>
    ${listSections}
  `;

  const footer = `
    <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #DAE1EB; text-align: center; font-size: 12px; color: #778398;">
      Generated securely on-device by Catalyst Cash | CatalystCash.app
    </div>
  `;

  return `<!DOCTYPE html><html><body style="width:800px;padding:42px;background:#FFFFFF;color:#161C26;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">${header}${hero}${content}${footer}</body></html>`;
}
