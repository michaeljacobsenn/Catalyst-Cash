import { T } from "../../constants.js";
import type { OnboardingProfile } from "../../../types/index.js";
import { getPrimaryIntent, INTENTS } from "../../onboarding/intents.js";
import { TRIAL_LENGTH_DAYS } from "../../subscription/trial.js";
import UiGlyph from "../../UiGlyph.js";
import { WizBtn, WizardActionRow, WizardCallout, WizardPageLead, WizardSection } from "./primitives.js";

export function PageDone({
  onFinish,
  profile,
  preferredName,
  trialClaimed = false,
  trialDeferred = false,
}: {
  onFinish: () => void;
  profile?: OnboardingProfile | null;
  preferredName?: string;
  trialClaimed?: boolean;
  trialDeferred?: boolean;
}) {
  const primaryIntent = getPrimaryIntent(profile);
  const primaryDefinition = primaryIntent ? INTENTS[primaryIntent] : null;
  const name = String(preferredName || "").trim();
  const prefersReducedMotion =
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const nextSteps = primaryDefinition?.checklistSteps.length
    ? primaryDefinition.checklistSteps.map((step) => [primaryDefinition.glyph, step.title, step.desc])
    : [
        ["⚡", "Run your first audit", "Turn your setup into a prioritized next move."],
        ["🏦", "Link banks later if you want", "Manual entry works fine. Live sync is just a convenience layer."],
        ["⚙️", "Refine anything in Settings", "Targets, security, retirement tracking, and themes stay editable."],
      ];

  return (
    <div>
      <style>{`
        @keyframes doneRowIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        @media (prefers-reduced-motion: reduce) { .done-row-enter { animation: none !important; opacity: 1 !important; } }
      `}</style>
      {trialClaimed ? (
        <WizardCallout tone="success">
          <div style={{ fontSize: 12, fontWeight: 850, color: T.accent.emerald, marginBottom: 4 }}>
            Pro trial active · {TRIAL_LENGTH_DAYS} days
          </div>
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
            Full Pro caps are on for your first week: deeper audits, more Ask AI, and the full toolkit. Nothing renews and nothing needs cancelling.
          </div>
        </WizardCallout>
      ) : null}

      <WizardPageLead title={name ? `${name}, your first money audit is ready.` : "Your first money audit is ready."}>
        Start with the audit, then use the result to decide which recurring cost, reward opportunity, or cash move deserves attention first.
      </WizardPageLead>

      {trialDeferred ? (
        <p style={{ margin: "-6px 0 18px", color: T.text.secondary, fontSize: 12, lineHeight: 1.5 }}>
          Your free Pro week is still waiting. Claim it anytime from the Pro screen.
        </p>
      ) : null}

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
          {nextSteps.map(([icon, title, sub], index) => (
            <div
              key={title}
              className="done-row-enter"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "12px 0",
                borderTop: `1px solid ${T.border.subtle}`,
                opacity: prefersReducedMotion ? 1 : 0,
                animation: prefersReducedMotion
                  ? "none"
                  : `doneRowIn 0.34s cubic-bezier(0.2, 0.8, 0.2, 1) ${0.12 + index * 0.12}s forwards`,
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

      <WizardCallout>
        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, marginBottom: 4 }}>
          A note from the founder
        </div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55 }}>
          For years my money was scattered across half a dozen apps, and none of them could see the whole picture or tell me the smartest next move. So I built Catalyst Cash for myself, and it helped enough that I knew it could do the same for you. You've already done the hardest part by setting up. Run your first audit, keep the tools that fit your life, and come back often: the more Catalyst Cash learns, the harder it works for you. Glad you're here.
        </div>
        <div style={{ fontSize: 11, fontWeight: 700, color: T.text.dim, marginTop: 8 }}>
          Michael, Founder of Catalyst Cash
        </div>
      </WizardCallout>

      <WizardActionRow style={{ display: "grid" }}>
        <WizBtn onClick={onFinish} style={{ width: "100%", fontSize: 16 }}>
          {trialClaimed ? "Start my Pro week" : "Go to Dashboard"}
        </WizBtn>
      </WizardActionRow>
    </div>
  );
}
