import type { ParsedAuditSections } from "../../../types/index.js";
import type { TimelineRow } from "./model.js";

export interface ResultsSectionApplicability {
  radarApplicable: boolean;
  longRangeRadarApplicable: boolean;
  forwardRadarApplicable: boolean;
  investmentsApplicable: boolean;
}

function isEmptySectionLine(line: string) {
  const normalized = String(line || "")
    .replace(/^\s*(?:[-*•]\s+|\d+\.\s+)/, "")
    .replace(/\*\*/g, "")
    .replace(/[.:[\]\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!normalized) return true;
  return /^(?:n\/a|none|omit|empty|not applicable(?: yet)?|no (?:items?|radar|long[- ]range radar|forward radar|investment(?:s)?|investment data)|0(?:\.0+)?(?: items?)?)$/.test(normalized);
}

export function hasMeaningfulResultsSectionContent(content: string | null | undefined) {
  const lines = String(content || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;
  return lines.some((line) => !isEmptySectionLine(line));
}

export function buildResultsSectionApplicability({
  sections,
  radarRows = [],
  longRangeRows = [],
  forwardRadarRows = [],
  investmentsApplicable = false,
}: {
  sections?: Partial<ParsedAuditSections> | null | undefined;
  radarRows?: TimelineRow[];
  longRangeRows?: TimelineRow[];
  forwardRadarRows?: TimelineRow[];
  investmentsApplicable?: boolean;
}): ResultsSectionApplicability {
  return {
    radarApplicable: radarRows.length > 0 || hasMeaningfulResultsSectionContent(sections?.radar),
    longRangeRadarApplicable: longRangeRows.length > 0 || hasMeaningfulResultsSectionContent(sections?.longRange),
    forwardRadarApplicable: forwardRadarRows.length > 0 || hasMeaningfulResultsSectionContent(sections?.forwardRadar),
    investmentsApplicable: Boolean(investmentsApplicable || hasMeaningfulResultsSectionContent(sections?.investments)),
  };
}
