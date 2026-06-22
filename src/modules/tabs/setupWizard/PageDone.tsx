import { T } from "../../constants.js";
import UiGlyph from "../../UiGlyph.js";
import { WizBtn, WizardActionRow, WizardPageLead, WizardSection } from "./primitives.js";

export function PageDone({ onFinish }: { onFinish: () => void }) {
  return (
    <div>
      <WizardPageLead title="Your first money audit is ready.">
        Start with the audit, then use the result to decide which recurring cost, reward opportunity, or cash move deserves attention first.
      </WizardPageLead>

      <WizardSection
        style={{
          marginBottom: 22,
        }}
      >
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
          <div
            style={{
              width: 58,
              height: 58,
              borderRadius: 18,
              background: T.accent.primaryDim,
              border: `1px solid ${T.accent.primary}24`,
              display: "grid",
              placeItems: "center",
            }}
          >
            <UiGlyph glyph="🎉" size={34} color={T.accent.primary} />
          </div>
        </div>

        <div style={{ display: "grid", gap: 10 }}>
          {[
            ["⚡", "Run your first audit", "Turn your setup into a prioritized next move."],
            ["🏦", "Link banks later if you want", "Manual entry works fine. Live sync is just a convenience layer."],
            ["⚙️", "Refine anything in Settings", "Targets, security, retirement tracking, and themes stay editable."],
          ].map(([icon, title, sub]) => (
            <div
              key={title}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "12px 0",
                borderTop: `1px solid ${T.border.subtle}`,
              }}
            >
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 12,
                  flexShrink: 0,
                  background: T.accent.primaryDim,
                  border: `1px solid ${T.accent.primary}20`,
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <UiGlyph glyph={icon} size={17} color={T.accent.primary} />
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, lineHeight: 1.2 }}>{title}</div>
                <div style={{ fontSize: 11, color: T.text.dim, marginTop: 2, lineHeight: 1.35 }}>{sub}</div>
              </div>
            </div>
          ))}
        </div>
      </WizardSection>

      <WizardActionRow style={{ display: "grid" }}>
        <WizBtn onClick={onFinish} style={{ width: "100%", fontSize: 16 }}>
          Go to Dashboard
        </WizBtn>
      </WizardActionRow>
    </div>
  );
}
