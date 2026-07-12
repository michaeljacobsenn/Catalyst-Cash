import { useEffect, useMemo, useRef, useState } from "react";
import type { OnboardingProfile } from "../../../types/index.js";
import { T } from "../../constants.js";
import { getPrimaryIntent, INTENTS } from "../../onboarding/intents.js";
import { deferTrialOffer, markTrialClaimCelebrationPending, startTrial, trackTrialOfferSeen, TRIAL_LENGTH_DAYS } from "../../subscription/trial.js";
import { PRO_UNLOCKS, PRO_VALUE_PILLARS, type ProUnlockGroup } from "../proPaywall/copy.js";
import UiGlyph from "../../UiGlyph.js";
import { WizardActionRow, WizardPageLead, WizBtn } from "./primitives.js";

interface PageTrialOfferProps {
  profile: OnboardingProfile | null;
  preferredName?: string;
  onClaimed: () => void;
  onSkip: () => void;
  onBack: () => void;
}

interface TrialValueRow {
  title: string;
  detail: string;
  icon: (typeof PRO_VALUE_PILLARS)[number]["icon"];
}

export function pickTrialValueRows(profile: OnboardingProfile | null | undefined): TrialValueRow[] {
  const primaryIntent = getPrimaryIntent(profile);
  const definition = primaryIntent && primaryIntent !== "explore" ? INTENTS[primaryIntent] : null;
  const groupOrder = definition?.paywallGroupOrder;
  if (!groupOrder?.length) return PRO_VALUE_PILLARS;
  const rows: TrialValueRow[] = [];
  const used = new Set<string>();
  for (const group of groupOrder as ProUnlockGroup[]) {
    const unlock = PRO_UNLOCKS.find((item) => item.group === group && !used.has(item.id));
    if (!unlock) continue;
    used.add(unlock.id);
    rows.push({ title: unlock.title, detail: unlock.detail, icon: unlock.icon });
    if (rows.length >= 3) break;
  }
  return rows.length >= 3 ? rows : PRO_VALUE_PILLARS;
}

export function trialReassuranceCopy(profile: OnboardingProfile | null | undefined): string {
  if (profile?.moneyFeeling === "stressed") {
    return "No card, no auto-renewal, and nothing to remember to cancel. If you do nothing, you simply stay on the free plan and keep all of your data.";
  }
  return "No card and no auto-renewal. On day 7 you keep the free plan, and your data never leaves.";
}

export function PageTrialOffer({ profile, preferredName, onClaimed, onSkip, onBack }: PageTrialOfferProps) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const impressionTracked = useRef(false);

  const name = String(preferredName || "").trim();
  const primaryIntent = getPrimaryIntent(profile);
  const definition = primaryIntent && primaryIntent !== "explore" ? INTENTS[primaryIntent] : null;
  const valueRows = useMemo(() => pickTrialValueRows(profile), [profile]);

  useEffect(() => {
    if (impressionTracked.current) return;
    impressionTracked.current = true;
    void trackTrialOfferSeen("onboarding");
  }, []);

  const handleSkip = async () => {
    await deferTrialOffer("onboarding").catch(() => null);
    onSkip();
  };

  const handleClaim = async () => {
    setStarting(true);
    setError(null);
    try {
      const result = await startTrial({ source: "onboarding" });
      if (!result.started) {
        setUnavailable(true);
        setError("This trial is not available for this account right now. You can keep going on the free plan.");
        return;
      }
      await markTrialClaimCelebrationPending().catch(() => null);
      onClaimed();
    } catch {
      setError("The trial could not be started. You can retry, or continue and claim it later from the Pro screen.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <div>
      <WizardPageLead title={name ? `${name}, your first week is on us` : "Your first week is on us"}>
        Everything you just set up works harder with Pro: deeper audits, more Ask AI, and the full toolkit. Claiming takes one tap and expires quietly on its own.
      </WizardPageLead>

      {definition?.paywallHighlight ? (
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 12,
            margin: "0 -12px 16px",
            padding: "12px 12px 13px",
            border: `1px solid ${T.accent.primary}2E`,
            borderRadius: 14,
            background: `${T.accent.primary}09`,
            boxShadow: `0 0 28px ${T.accent.primaryGlow}, inset 0 1px 0 rgba(255,255,255,0.03)`,
          }}
        >
          <div style={{ width: 34, height: 34, borderRadius: 10, flexShrink: 0, display: "grid", placeItems: "center", background: T.accent.primaryDim, border: `1px solid ${T.accent.primary}20` }}>
            <UiGlyph glyph={definition.glyph} size={16} color={T.accent.primary} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ color: T.text.dim, fontSize: 10.5, fontWeight: 650 }}>Matched to your goal</div>
            <div style={{ marginTop: 2, color: T.text.primary, fontSize: 13, fontWeight: 800, lineHeight: 1.25 }}>{definition.label}</div>
            <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.45 }}>{definition.paywallHighlight}</div>
          </div>
        </div>
      ) : null}

      <div style={{ display: "grid", marginBottom: 18 }}>
        {valueRows.map((row, index) => {
          const Icon = row.icon;
          return (
            <div
              key={row.title}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
                padding: index > 0 ? "12px 0" : "2px 0 12px",
                borderTop: index > 0 ? `1px solid ${T.border.subtle}` : "none",
              }}
            >
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  flexShrink: 0,
                  background: T.accent.primaryDim,
                  border: `1px solid ${T.accent.primary}20`,
                  display: "grid",
                  placeItems: "center",
                  color: T.accent.primary,
                }}
              >
                <Icon size={16} color={T.accent.primary} />
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, lineHeight: 1.25 }}>{row.title}</div>
                <div style={{ fontSize: 11.5, color: T.text.dim, marginTop: 3, lineHeight: 1.45 }}>{row.detail}</div>
              </div>
            </div>
          );
        })}
      </div>

      {error ? (
        <p role="alert" style={{ margin: "0 0 14px", color: T.status.red, fontSize: 12, lineHeight: 1.45 }}>
          {error}
        </p>
      ) : null}

      <WizardActionRow style={{ display: "grid" }}>
        <WizBtn
          onClick={() => void handleClaim()}
          disabled={starting || unavailable}
          style={{ width: "100%", fontSize: 15, minHeight: 52 }}
        >
          {starting ? "Starting your trial…" : `Claim my free ${TRIAL_LENGTH_DAYS} days`}
        </WizBtn>
        <p style={{ margin: "10px 0 0", color: T.text.dim, fontSize: 11, lineHeight: 1.5, textAlign: "center" }}>{trialReassuranceCopy(profile)}</p>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
          <WizBtn variant="skip" onClick={onBack} style={{ minWidth: 84 }}>
            ← Back
          </WizBtn>
          <WizBtn variant="ghost" onClick={() => void handleSkip()}>
            Continue on Free
          </WizBtn>
        </div>
      </WizardActionRow>
    </div>
  );
}
