import { T } from "../../constants.js";
import { CATALYST_METHOD_DESCRIPTION, CATALYST_METHOD_EYEBROW, CATALYST_METHOD_LOOP_GLYPH, CATALYST_METHOD_STEPS, CATALYST_METHOD_TITLE } from "../../methodFraming.js";
import UiGlyph from "../../UiGlyph.js";
import { NavRow, WizardCallout, WizardSection } from "./primitives.js";

export function PageMethod({ onNext, onBack, onSkip }: { onNext: () => void; onBack: () => void; onSkip: () => void }) {
  return (
    <>
      <div style={{ marginBottom: 22, padding: "2px 2px 0" }}>
        <div
          style={{
            fontSize: 10,
            fontWeight: 850,
            color: T.text.dim,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            fontFamily: T.font.mono,
            marginBottom: 6,
          }}
        >
          {CATALYST_METHOD_EYEBROW}
        </div>
        <h2 style={{ margin: 0, fontSize: 28, lineHeight: 1.1, fontWeight: 900, color: T.text.primary, letterSpacing: 0 }}>
          {CATALYST_METHOD_TITLE}
        </h2>
        <p style={{ margin: "8px 0 0", fontSize: 13, lineHeight: 1.5, color: T.text.secondary }}>{CATALYST_METHOD_DESCRIPTION}</p>
      </div>

      <WizardSection
        title="The loop"
        description="Setup gives Catalyst the shape of your money life. The weekly loop keeps the guidance current without making every decision feel like a project."
        icon={<UiGlyph glyph={CATALYST_METHOD_LOOP_GLYPH} size={17} />}
      >
        <div style={{ display: "grid", gap: 12 }}>
          {CATALYST_METHOD_STEPS.map((step, index) => (
            <div
              key={step.id}
              style={{
                display: "grid",
                gridTemplateColumns: "42px minmax(0, 1fr)",
                gap: 12,
                alignItems: "start",
                padding: "2px 0 14px",
                borderBottom: index === CATALYST_METHOD_STEPS.length - 1 ? "none" : `1px solid ${T.border.subtle}`,
              }}
            >
              <div
                aria-hidden="true"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  display: "grid",
                  placeItems: "center",
                  background: T.bg.surface,
                  border: `1px solid ${T.border.subtle}`,
                  color: T.accent.primary,
                }}
              >
                <UiGlyph glyph={step.glyph} size={17} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono }}>0{index + 1}</span>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 850, color: T.text.primary }}>{step.title}</h3>
                </div>
                <p style={{ margin: "5px 0 0", fontSize: 13, lineHeight: 1.48, color: T.text.secondary }}>{step.body}</p>
              </div>
            </div>
          ))}
        </div>
      </WizardSection>

      <WizardCallout>
        You can skip this and come back from the Guide. The rest of setup only asks for details Catalyst needs to make the briefing useful.
      </WizardCallout>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} nextLabel="Continue →" />
    </>
  );
}
