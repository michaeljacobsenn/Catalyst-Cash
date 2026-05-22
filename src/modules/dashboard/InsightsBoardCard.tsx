import { T } from "../constants.js";
import { MessageCircle } from "../icons";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";

interface InsightsBoardCardProps {
  visible: boolean;
  summary: string;
  fallbackSummary: string;
  insightSentences: string[];
  safetyColor: string;
  safetyLabel: string;
  primaryRiskLabel: string;
  isSmallPhone: boolean;
  onViewFullAudit?: () => void;
  onDiscussWithCFO?: () => void;
}

export default function InsightsBoardCard({
  visible,
  summary,
  fallbackSummary,
  insightSentences,
  safetyColor,
  safetyLabel,
  primaryRiskLabel,
  isSmallPhone,
  onViewFullAudit,
  onDiscussWithCFO,
}: InsightsBoardCardProps) {
  if (!visible) return null;

  const auditSummary = summary || insightSentences[0] || fallbackSummary;

  return (
    <section
      style={{
        ...sectionOpenStyle(SECTION_TONES.primary, { gap: 0, padding: isSmallPhone ? "16px 0" : "18px 0" }),
        padding: isSmallPhone ? "16px 0" : "18px 0",
        marginBottom: 14,
        background: "transparent",
        borderBottom: `1px solid ${T.border.subtle}`,
        boxShadow: "none",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 8, flexWrap: "wrap" }}>
        <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.05em", textTransform: "uppercase" }}>
          From your last audit
        </div>
        <div style={{ color: safetyColor, fontSize: 10, fontWeight: 800, fontFamily: T.font.mono, letterSpacing: "0.04em" }}>
          {safetyLabel}
        </div>
      </div>

      <div style={{ fontSize: 13, fontWeight: 700, color: T.text.primary, lineHeight: 1.45, marginBottom: 8 }}>
        {auditSummary}
      </div>
      <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45, marginBottom: 12 }}>
        {primaryRiskLabel}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {onViewFullAudit && (
          <button type="button"
            onClick={onViewFullAudit}
            style={{
              padding: 0,
              border: "none",
              background: "transparent",
              color: T.accent.primary,
              fontSize: 12,
              fontWeight: 800,
              cursor: "pointer",
              lineHeight: 1.35,
            }}
          >
            View full audit →
          </button>
        )}
        {onDiscussWithCFO && (
          <button type="button"
            className="hover-btn"
            onClick={onDiscussWithCFO}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              padding: "9px 12px",
              borderRadius: T.radius.md,
              background: T.bg.surface,
              border: `1px solid ${T.border.default}`,
              color: T.accent.primary,
              fontSize: 12,
              fontWeight: 800,
              cursor: "pointer",
              marginLeft: "auto",
            }}
          >
            <MessageCircle size={14} strokeWidth={2.4} />
            Discuss with your AI CFO
          </button>
        )}
      </div>
    </section>
  );
}
