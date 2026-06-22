import { useState, type CSSProperties } from "react";
import { T } from "../../constants.js";
import { Check } from "../../icons.js";
import {
  WizBtn,
  WizardActionRow,
  WizardCallout,
  WizardPageLead,
  WizardSection,
} from "./primitives.js";

const iconTileStyle: CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 12,
  flexShrink: 0,
  background: T.accent.primaryDim,
  border: `1px solid ${T.accent.primary}24`,
  color: T.accent.primary,
  display: "grid",
  placeItems: "center",
  fontSize: 11,
  fontWeight: 900,
  fontFamily: T.font.mono,
};

interface PageWelcomeProps {
  onNext: () => void;
  onStartFast: () => void;
  onPreviewSample: () => void;
  previewingSample?: boolean;
}

export function PageWelcome({ onNext, onStartFast, onPreviewSample, previewingSample = false }: PageWelcomeProps) {
  const [accepted, setAccepted] = useState(false);
  return (
    <div>
      <WizardPageLead eyebrow="Find money. Keep more of it." title="Start with one private money audit.">
        Add only the details you choose. Catalyst can then surface recurring-cost leaks, card-reward opportunities, and the next money move worth reviewing. Quick Start gets you there faster; add depth later.
      </WizardPageLead>

      <WizardSection>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
          <img
            src="./icon-512.png"
            alt="Catalyst Cash"
            style={{
              width: 58,
              height: 58,
              borderRadius: 16,
              border: `1px solid ${T.border.subtle}`,
            }}
          />
        </div>

        <div style={{ display: "grid", gap: 10 }}>
          {[
            ["1", "Add the essentials", "Pay timing, weekly spending, and your cash floor."],
            ["2", "Run your first audit", "Turn those inputs into a prioritized private briefing."],
            ["3", "Act on the best opportunity", "Review recurring costs, rewards, cash timing, or the next move Catalyst surfaces."],
          ].map(([icon, title, sub]) => (
            <div
              key={title}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "11px 0",
                borderTop: `1px solid ${T.border.subtle}`,
              }}
            >
              <div style={iconTileStyle}>{icon}</div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, lineHeight: 1.2 }}>{title}</div>
                <div style={{ fontSize: 11, color: T.text.dim, marginTop: 2, lineHeight: 1.35 }}>{sub}</div>
              </div>
            </div>
          ))}
        </div>
      </WizardSection>

      <WizardCallout>
        <div style={{ fontSize: 10, fontWeight: 850, color: T.text.secondary, textTransform: "uppercase", letterSpacing: "0.1em", fontFamily: T.font.mono, marginBottom: 8 }}>
          What stays private
        </div>
        <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary }}>On-device by default</div>
        <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5, marginTop: 4 }}>
          Core financial data stays local. Bank sync and backups stay optional.
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 10 }}>
          {["On-device by default", "Optional bank sync", "Optional backup"].map(item => (
            <div
              key={item}
              style={{
                padding: "6px 9px",
                borderRadius: 999,
                background: "transparent",
                border: `1px solid ${T.border.subtle}`,
                fontSize: 10,
                color: T.text.secondary,
                fontWeight: 700,
              }}
            >
              {item}
            </div>
          ))}
        </div>
      </WizardCallout>

      <WizardSection style={{ marginTop: 16, marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div
            onClick={() => setAccepted(!accepted)}
            role="checkbox"
            aria-checked={accepted}
            aria-label="Accept legal disclaimer"
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              flexShrink: 0,
              marginTop: 1,
              cursor: "pointer",
              background: accepted ? T.accent.primary : "transparent",
              border: `2px solid ${accepted ? T.accent.primary : T.border.default}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
            }}
          >
            {accepted && <Check size={13} color="#fff" strokeWidth={3} />}
          </div>
          <p style={{ fontSize: 10, color: T.text.secondary, lineHeight: 1.55, margin: 0 }}>
            I understand that this app provides{" "}
            <strong style={{ color: T.text.primary }}>AI-generated educational content only</strong> and is{" "}
            <strong style={{ color: T.status.amber }}>
              not a substitute for professional financial, tax, legal, or investment advice
            </strong>
            . I will consult a licensed professional before making financial decisions.
          </p>
        </div>
      </WizardSection>

      <div style={{ fontSize: 10, color: T.text.dim, marginBottom: 10, textAlign: "center" }}>You can change any of this later in Settings.</div>

      <WizardActionRow style={{ display: "grid", gap: 10 }}>
        <WizBtn onClick={onNext} disabled={!accepted} style={{ width: "100%", fontSize: 15 }}>
          Full Setup →
        </WizBtn>
        <WizBtn onClick={onStartFast} disabled={!accepted} variant="ghost" style={{ width: "100%", fontSize: 14 }}>
          I’ll add detail later
        </WizBtn>
        <WizBtn
          onClick={onPreviewSample}
          disabled={!accepted || previewingSample}
          variant="ghost"
          style={{ width: "100%", fontSize: 13 }}
        >
          {previewingSample ? "Opening sample…" : "Preview a sample finding"}
        </WizBtn>
        <div style={{ fontSize: 10, color: T.text.dim, lineHeight: 1.4, textAlign: "center" }}>
          Sample scenario · Demo data — not your money
        </div>
      </WizardActionRow>
    </div>
  );
}
