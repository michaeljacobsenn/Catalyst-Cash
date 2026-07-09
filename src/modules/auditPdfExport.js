import { APP_VERSION } from "./constants.js";
import { extractDashboardMetrics } from "./auditExportMetrics.js";
import { getAuditMissedRewardsExportItems } from "./auditMissedRewards.js";
import { SimplePdfDocument } from "./simplePdf.js";
import { summarizeNextActionForExport } from "./utils/auditModel.js";
import { fmt } from "./utils/formatting.js";

const PDF_PAGE = {
  width: 612,
  height: 792,
  marginX: 48,
  marginY: 48,
  bottomY: 720,
};

const PDF_COLORS = {
  page: [255, 255, 255],
  ink: [22, 28, 38],
  strong: [34, 48, 67],
  muted: [85, 98, 117],
  faint: [119, 131, 152],
  border: [218, 225, 235],
  surface: [246, 248, 252],
  surfaceStrong: [241, 245, 251],
  purple: [123, 105, 216],
  emerald: [41, 149, 106],
  teal: [15, 148, 136],
  copper: [182, 126, 59],
  red: [204, 87, 100],
};

function normalizeList(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((entry) => normalizeExportValue(entry)).filter(Boolean);
  const normalized = normalizeExportValue(value);
  return normalized ? [normalized] : [];
}

function summarizeAuditObject(value) {
  if (!value || typeof value !== "object") return "";
  if (typeof value.title === "string" || typeof value.detail === "string") {
    const parts = [value.title, value.detail, value.amount].filter(Boolean);
    return parts.join(" | ");
  }
  if (typeof value.level === "string" && (typeof value.title === "string" || typeof value.detail === "string")) {
    return `[${String(value.level).toUpperCase()}] ${[value.title, value.detail].filter(Boolean).join(": ")}`;
  }
  if (typeof value.status === "string" && (typeof value.title === "string" || typeof value.subtitle === "string")) {
    return [value.title, value.subtitle, value.status].filter(Boolean).join(" | ");
  }
  if (typeof value.item === "string") {
    return [value.date, value.item, value.amount].filter(Boolean).join(" | ");
  }
  return JSON.stringify(value);
}

function normalizeExportValue(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((entry) => normalizeExportValue(entry)).filter(Boolean).join(" | ");
  if (typeof value === "object") return summarizeAuditObject(value);
  return String(value);
}

function formatPdfScalar(value, { money = false } = {}) {
  if (value == null || value === "") return "—";
  if (money && typeof value === "number") return fmt(value);
  if (Array.isArray(value)) return value.map((entry) => normalizeExportValue(entry)).filter(Boolean).join(" | ") || "—";
  if (typeof value === "object") return summarizeAuditObject(value) || "—";
  return String(value);
}

function sanitizePdfLine(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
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

function getStatusStyle(status) {
  if (status === "GREEN") {
    return {
      label: "Green",
      color: PDF_COLORS.emerald,
      fillColor: [238, 250, 244],
      borderColor: [184, 226, 205],
    };
  }
  if (status === "YELLOW") {
    return {
      label: "Yellow",
      color: PDF_COLORS.copper,
      fillColor: [255, 248, 237],
      borderColor: [232, 196, 153],
    };
  }
  if (status === "RED") {
    return {
      label: "Red",
      color: PDF_COLORS.red,
      fillColor: [255, 243, 245],
      borderColor: [233, 182, 189],
    };
  }
  return {
    label: "Review",
    color: PDF_COLORS.purple,
    fillColor: [245, 243, 255],
    borderColor: [207, 199, 246],
  };
}

async function loadCatalystIconBytes() {
  if (typeof fetch !== "function") return null;
  try {
    const response = await fetch("/icon-192.png", { cache: "force-cache" });
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

export async function buildAuditPdfBase64(audit, dateStr, options = {}) {
  const parsed = audit?.parsed || {};
  const metrics = extractDashboardMetrics(parsed);
  const statusStyle = getStatusStyle(parsed.status);
  const catalystIconBytes = options.iconBytes || await loadCatalystIconBytes();
  const pdf = new SimplePdfDocument({
    width: PDF_PAGE.width,
    height: PDF_PAGE.height,
    metadata: {
      title: `Catalyst Cash Financial Audit ${dateStr}`,
      author: "Catalyst Cash",
      subject: "Review-ready financial audit",
      creator: `Catalyst Cash ${APP_VERSION}`,
      keywords: "finance, audit, portfolio, catalyst cash",
    },
  });
  let catalystIcon = null;
  if (catalystIconBytes) {
    try {
      catalystIcon = pdf.addPngImage(catalystIconBytes);
    } catch {
      catalystIcon = null;
    }
  }

  const pageWidth = pdf.width;
  const pageHeight = pdf.height;
  const contentWidth = pageWidth - PDF_PAGE.marginX * 2;
  let cursorY = PDF_PAGE.marginY;

  const drawPageChrome = () => {
    pdf.drawRoundedRect(0, 0, pageWidth, 18, 0, {
      fillColor: [247, 249, 252],
      borderColor: [247, 249, 252],
      lineWidth: 0,
    });
    pdf.drawRoundedRect(PDF_PAGE.marginX, pageHeight - 38, 112, 18, 9, {
      fillColor: [246, 248, 252],
      borderColor: [218, 225, 235],
      lineWidth: 0.6,
    });
    pdf.drawText("Catalyst Cash", PDF_PAGE.marginX + 12, pageHeight - 26, {
      font: "bold",
      size: 8.5,
      color: PDF_COLORS.muted,
    });
    pdf.drawLine(PDF_PAGE.marginX, pageHeight - 48, pageWidth - PDF_PAGE.marginX, pageHeight - 48, {
      color: [229, 234, 242],
      width: 0.8,
    });
    pdf.drawText("Review-ready financial export", pageWidth - PDF_PAGE.marginX - 142, pageHeight - 26, {
      size: 8.5,
      color: PDF_COLORS.faint,
    });
  };

  drawPageChrome();

  const ensureSpace = (heightNeeded = 20) => {
    if (cursorY + heightNeeded <= PDF_PAGE.bottomY) return;
    pdf.addPage();
    drawPageChrome();
    cursorY = PDF_PAGE.marginY;
  };

  const addWrappedText = (text, options = {}) => {
    const {
      x = PDF_PAGE.marginX,
      style = "normal",
      size = 11,
      color = PDF_COLORS.muted,
      maxWidth = contentWidth,
      lineHeight = size * 1.4,
      gapAfter = 10,
    } = options;
    const cleanText = sanitizePdfLine(text);
    if (!cleanText) return;

    const lines = pdf.splitTextToSize(cleanText, maxWidth, {
      font: style,
      size,
    });
    ensureSpace(lines.length * lineHeight + gapAfter);
    pdf.drawText(lines, x, cursorY, {
      font: style,
      size,
      color,
      lineHeight,
    });
    cursorY += lines.length * lineHeight + gapAfter;
  };

  const addSectionHeading = (title) => {
    ensureSpace(36);
    pdf.drawText(title, PDF_PAGE.marginX, cursorY + 14, {
      font: "bold",
      size: 14,
      color: PDF_COLORS.strong,
    });
    pdf.drawRoundedRect(PDF_PAGE.marginX, cursorY + 24, 42, 3, 1.5, {
      fillColor: PDF_COLORS.purple,
      borderColor: PDF_COLORS.purple,
      lineWidth: 0,
    });
    cursorY += 40;
  };

  const addBulletList = (title, items) => {
    if (!items.length) return;
    addSectionHeading(title);
    for (const item of items) {
      addWrappedText(`- ${item}`, {
        size: 11,
        color: PDF_COLORS.muted,
        gapAfter: 6,
      });
    }
    cursorY += 6;
  };

  const addSnapshotGrid = (rows) => {
    if (!rows.length) return;
    const rowHeight = 26;
    ensureSpace(rows.length * rowHeight + 12);
    pdf.drawRoundedRect(PDF_PAGE.marginX, cursorY, contentWidth, rows.length * rowHeight + 4, 8, {
      fillColor: PDF_COLORS.page,
      borderColor: PDF_COLORS.border,
      lineWidth: 0.8,
    });
    rows.forEach(([label, value], index) => {
      const y = cursorY + index * rowHeight + 16;
      if (index > 0) {
        pdf.drawLine(PDF_PAGE.marginX + 12, cursorY + index * rowHeight + 2, pageWidth - PDF_PAGE.marginX - 12, cursorY + index * rowHeight + 2, {
          color: [234, 238, 245],
          width: 0.6,
        });
      }
      pdf.drawText(label, PDF_PAGE.marginX + 16, y, {
        size: 10,
        color: PDF_COLORS.faint,
      });
      pdf.drawText(value, PDF_PAGE.marginX + contentWidth * 0.46, y, {
        font: "bold",
        size: 10.5,
        color: PDF_COLORS.strong,
      });
    });
    cursorY += rows.length * rowHeight + 18;
  };

  const drawMetricCard = ({ x, y, width, height, label, value, fillColor = PDF_COLORS.surface, borderColor = PDF_COLORS.border, labelColor = PDF_COLORS.faint, valueColor = PDF_COLORS.ink, valueSize = 19 }) => {
    pdf.drawRoundedRect(x, y, width, height, 8, {
      fillColor,
      borderColor,
      lineWidth: 0.9,
    });
    pdf.drawText(String(label).toUpperCase(), x + 14, y + 18, {
      font: "bold",
      size: 9,
      color: labelColor,
    });
    const lines = pdf.splitTextToSize(sanitizePdfLine(value), width - 28, {
      font: "bold",
      size: valueSize,
    });
    pdf.drawText(lines.slice(0, 2), x + 14, y + 43, {
      font: "bold",
      size: valueSize,
      color: valueColor,
      lineHeight: valueSize * 1.2,
    });
  };

  const headerY = cursorY;
  if (catalystIcon) {
    pdf.drawImage(catalystIcon, PDF_PAGE.marginX, headerY, 52, 52);
  } else {
    pdf.drawRoundedRect(PDF_PAGE.marginX, headerY, 52, 52, 12, {
      fillColor: [245, 243, 255],
      borderColor: [207, 199, 246],
      lineWidth: 0.8,
    });
    pdf.drawText("CC", PDF_PAGE.marginX + 14, headerY + 31, {
      font: "bold",
      size: 16,
      color: PDF_COLORS.purple,
    });
  }
  pdf.drawText("Audit export", pageWidth - PDF_PAGE.marginX - 92, headerY + 10, {
    font: "bold",
    size: 9,
    color: PDF_COLORS.purple,
  });
  pdf.drawText(`v${APP_VERSION}`, pageWidth - PDF_PAGE.marginX - 35, headerY + 27, {
    size: 8.5,
    color: PDF_COLORS.faint,
  });
  pdf.drawText("Catalyst Cash Financial Audit", PDF_PAGE.marginX + 68, headerY + 23, {
    font: "bold",
    size: 24,
    color: PDF_COLORS.ink,
  });
  pdf.drawText("Decision-ready record for CPA, advisor, or household review", PDF_PAGE.marginX + 70, headerY + 46, {
    font: "bold",
    size: 10.5,
    color: PDF_COLORS.muted,
  });
  pdf.drawText(`Executed ${dateStr} | ${formatAuditModeLabel(parsed.mode)}`, PDF_PAGE.marginX + 70, headerY + 62, {
    size: 10,
    color: PDF_COLORS.faint,
  });
  cursorY = headerY + 94;

  ensureSpace(120);
  const cardGap = 14;
  const cardWidth = (contentWidth - cardGap * 2) / 3;
  const cardHeight = 90;
  const cardY = cursorY;

  drawMetricCard({
    x: PDF_PAGE.marginX,
    y: cardY,
    width: cardWidth,
    height: cardHeight,
    label: "Net Worth Estimate",
    value: formatPdfScalar(parsed.netWorth, { money: true }),
  });
  drawMetricCard({
    x: PDF_PAGE.marginX + cardWidth + cardGap,
    y: cardY,
    width: cardWidth,
    height: cardHeight,
    label: "Audit Status",
    value: formatPdfScalar(parsed.status || statusStyle.label),
    fillColor: statusStyle.fillColor,
    borderColor: statusStyle.borderColor,
    labelColor: statusStyle.color,
    valueColor: statusStyle.color,
  });
  drawMetricCard({
    x: PDF_PAGE.marginX + (cardWidth + cardGap) * 2,
    y: cardY,
    width: cardWidth,
    height: cardHeight,
    label: "Review Type",
    value: formatAuditModeLabel(parsed.mode),
    valueSize: 17,
  });
  cursorY += cardHeight + 26;

  addSectionHeading("Executive Summary");
  ensureSpace(90);
  const summaryText =
    [
      parsed?.healthScore?.summary,
      summarizeNextActionForExport(parsed?.structured?.nextAction),
      ...normalizeList(parsed?.alertsCard).slice(0, 2),
    ].filter(Boolean).join(" ");
  pdf.drawRoundedRect(PDF_PAGE.marginX, cursorY, contentWidth, 68, 8, {
    fillColor: [250, 251, 254],
    borderColor: [218, 225, 235],
    lineWidth: 0.8,
  });
  pdf.drawRoundedRect(PDF_PAGE.marginX, cursorY, 5, 68, 2.5, {
    fillColor: PDF_COLORS.teal,
    borderColor: PDF_COLORS.teal,
    lineWidth: 0,
  });
  const summaryLines = pdf.splitTextToSize(summaryText || "No executive summary was available for this audit.", contentWidth - 34, {
    font: "normal",
    size: 11,
  });
  pdf.drawText(summaryLines.slice(0, 4), PDF_PAGE.marginX + 18, cursorY + 20, {
    size: 11,
    color: PDF_COLORS.muted,
    lineHeight: 15,
  });
  cursorY += 84;

  const snapshotRows = [
    ["Checking", formatPdfScalar(metrics.checking, { money: true })],
    ["Vault", formatPdfScalar(metrics.vault, { money: true })],
    ["Pending", formatPdfScalar(metrics.pending, { money: true })],
    ["Debts", formatPdfScalar(metrics.debts, { money: true })],
    ["Available", formatPdfScalar(metrics.available, { money: true })],
    ["Health Score", formatPdfScalar(parsed?.healthScore?.score)],
    ["Health Grade", formatPdfScalar(parsed?.healthScore?.grade)],
  ];
  ensureSpace(42 + snapshotRows.length * 26);
  addSectionHeading("Financial Snapshot");
  addSnapshotGrid(snapshotRows);

  const dashboardRows = (parsed?.dashboardCard || []).map((row, index) => {
    const category = sanitizePdfLine(row?.category || `Card ${index + 1}`);
    const amount = sanitizePdfLine(row?.amount || "—");
    const status = sanitizePdfLine(row?.status || "—");
    return `${category}: ${amount} (${status})`;
  });
  addBulletList("Financial Highlights", dashboardRows);
  addBulletList("Watch Items", normalizeList(parsed?.alertsCard));
  addBulletList("Weekly Moves", normalizeList(parsed?.weeklyMoves));
  addBulletList("Missed Rewards", getAuditMissedRewardsExportItems(parsed));
  addBulletList("Risk Flags", normalizeList(parsed?.structured?.riskFlags || parsed?.degraded?.riskFlags));
  addBulletList("Priority Actions", normalizeList((parsed?.moveItems || []).map((item) => item?.text || "")));

  return pdf.toBase64();
}
