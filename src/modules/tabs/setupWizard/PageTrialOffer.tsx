import { useEffect, useMemo, useRef, useState } from "react";
import type { OnboardingProfile } from "../../../types/index.js";
import { T } from "../../constants.js";
import { getPrimaryIntent, INTENTS } from "../../onboarding/intents.js";
import { PRO_DAILY_CHAT_CAP, PRO_MONTHLY_AUDIT_CAP } from "../../planCatalog.js";
import { deferTrialOffer, markTrialClaimCelebrationPending, startTrial, trackTrialOfferSeen, TRIAL_LENGTH_DAYS } from "../../subscription/trial.js";
import { PRO_UNLOCKS, PRO_VALUE_PILLARS, type ProUnlockGroup } from "../proPaywall/copy.js";
import UiGlyph from "../../UiGlyph.js";
import { WizardActions, WizardPageLead } from "./primitives.js";

interface PageTrialOfferProps {
  profile: OnboardingProfile | null;
  preferredName?: string;
  exposureId: string;
  onClaimed: () => Promise<void> | void;
  onSkip: () => void;
  onBack: () => void;
}

interface TrialValueRow {
  title: string;
  detail: string;
  icon: (typeof PRO_VALUE_PILLARS)[number]["icon"];
}

const TRIAL_DETAIL_BY_GROUP: Record<ProUnlockGroup, string> = {
  audit: `Run up to ${PRO_MONTHLY_AUDIT_CAP} AI audits each month as your numbers change.`,
  negotiation: "Use verified cancel shortcuts and support scripts. You keep every dollar you save.",
  rewards: "Compare tracked cards, rewards, bonuses, and annual-fee tradeoffs.",
  privacy: "Keep your full audit archive and exports.",
  other: `Use ${PRO_DAILY_CHAT_CAP} Ask AI chats each day for deeper follow-up.`,
};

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
    rows.push({ title: unlock.title, detail: TRIAL_DETAIL_BY_GROUP[group], icon: unlock.icon });
    if (rows.length >= 3) break;
  }
  return rows.length >= 3 ? rows : PRO_VALUE_PILLARS;
}

export function trialReassuranceCopy(profile: OnboardingProfile | null | undefined): string {
  if (profile?.moneyFeeling === "stressed") {
    return "No card, no auto-renewal, and nothing to remember to cancel. If you do nothing, Pro ends after day 7 and your saved setup stays on Free.";
  }
  return "No card and no auto-renewal. After day 7, Pro ends automatically and your saved setup stays on Free.";
}

export function PageTrialOffer({ profile, preferredName, exposureId, onClaimed, onSkip, onBack }: PageTrialOfferProps) {
  const [starting, setStarting] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const impressionTracked = useRef(false);
  const actionPending = useRef(false);

  const name = String(preferredName || "").trim();
  const primaryIntent = getPrimaryIntent(profile);
  const definition = primaryIntent && primaryIntent !== "explore" ? INTENTS[primaryIntent] : null;
  const valueRows = useMemo(() => pickTrialValueRows(profile), [profile]);

  useEffect(() => {
    if (impressionTracked.current) return;
    impressionTracked.current = true;
    void trackTrialOfferSeen("onboarding", exposureId);
  }, [exposureId]);

  const handleSkip = async () => {
    if (actionPending.current) return;
    actionPending.current = true;
    setSkipping(true);
    try {
      await deferTrialOffer("onboarding", exposureId).catch(() => null);
      onSkip();
    } finally {
      actionPending.current = false;
      setSkipping(false);
    }
  };

  const handleClaim = async () => {
    if (actionPending.current || unavailable) return;
    actionPending.current = true;
    setStarting(true);
    setError(null);
    try {
      const result = await startTrial({ source: "onboarding", exposureId });
      if (!result.started) {
        setUnavailable(true);
        setError("This trial is not available for this account right now. You can keep going on the free plan.");
        return;
      }
      await onClaimed();
      await markTrialClaimCelebrationPending().catch(() => null);
    } catch {
      setError("The trial could not be started. You can retry, or continue and claim it later from the Pro screen.");
    } finally {
      actionPending.current = false;
      setStarting(false);
    }
  };

  return (
    <div>
      <WizardPageLead title={name ? `${name}, Your First Week Is on Us` : "Your First Week Is on Us"}>
        Unlock deeper audits, more Ask AI, and the full toolkit for seven days. It ends automatically.
      </WizardPageLead>

      {definition?.paywallHighlight ? (
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 12,
            margin: "0 -12px 12px",
            padding: "10px 12px",
            border: `1px solid ${T.accent.primary}2E`,
            borderRadius: 14,
            background: `${T.accent.primary}09`,
            boxShadow: `0 0 28px ${T.accent.primaryGlow}, inset 0 1px 0 rgba(255,255,255,0.03)`,
          }}
        >
          <div style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0, display: "grid", placeItems: "center", background: T.accent.primaryDim, border: `1px solid ${T.accent.primary}20` }}>
            <UiGlyph glyph={definition.glyph} size={16} color={T.accent.primary} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ color: T.text.secondary, fontSize: 11, fontWeight: 700 }}>Matched to Your Goal</div>
            <div style={{ marginTop: 2, color: T.text.primary, fontSize: 13, fontWeight: 800, lineHeight: 1.25 }}>{definition.label}</div>
            <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.45 }}>{definition.paywallHighlight}</div>
          </div>
        </div>
      ) : null}

      <section
        aria-label="Free and seven-day Pro comparison"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <div
          style={{
            minWidth: 0,
            padding: "10px 12px",
            borderRadius: 12,
            border: `1px solid ${T.border.default}`,
            background: T.bg.card,
          }}
        >
          <div style={{ color: T.text.primary, fontSize: 12, fontWeight: 850, lineHeight: 1.25 }}>Free Plan</div>
          <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>
            Core tools and free Catalyst AI.
          </div>
        </div>
        <div
          style={{
            minWidth: 0,
            padding: "10px 12px",
            borderRadius: 12,
            border: `1px solid ${T.accent.primary}45`,
            background: T.accent.primaryDim,
          }}
        >
          <div style={{ color: T.accent.primary, fontSize: 12, fontWeight: 850, lineHeight: 1.25 }}>
            {TRIAL_LENGTH_DAYS}-Day Pro
          </div>
          <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>
            Deeper audits and goal-matched tools.
          </div>
        </div>
      </section>

      <div style={{ display: "grid", marginBottom: 12 }}>
        {valueRows.map((row, index) => {
          const Icon = row.icon;
          return (
            <div
              key={row.title}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
                padding: index > 0 ? "10px 0" : "2px 0 10px",
                borderTop: index > 0 ? `1px solid ${T.border.subtle}` : "none",
              }}
            >
              <div
                style={{
                  width: 32,
                  height: 32,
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
                <div data-trial-value-detail="true" style={{ fontSize: 12, color: T.text.secondary, marginTop: 3, lineHeight: 1.4 }}>{row.detail}</div>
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

      <p data-trial-reassurance="true" style={{ margin: "0", color: T.text.secondary, fontSize: 12, lineHeight: 1.4, textAlign: "center" }}>
        {trialReassuranceCopy(profile)}
      </p>
      <style>{`
        @media (max-width: 480px) {
          .wizard-action-dock .wizard-action-leading .wiz-btn:first-child {
            width: 48px !important;
            min-width: 48px !important;
            padding-right: 8px !important;
            padding-left: 8px !important;
            gap: 0 !important;
            font-size: 0 !important;
          }
        }
        @media (max-width: 360px) {
          .wizard-action-dock {
            padding-right: max(12px, env(safe-area-inset-right, 0px)) !important;
            padding-left: max(12px, env(safe-area-inset-left, 0px)) !important;
          }
          .wizard-action-dock .wizard-action-dock-inner {
            gap: 6px !important;
          }
          .wizard-action-dock .wizard-action-leading .wiz-btn:first-child {
            width: 40px !important;
            min-width: 40px !important;
            padding-right: 6px !important;
            padding-left: 6px !important;
          }
          .wizard-action-dock .wizard-action-trailing {
            gap: 6px !important;
          }
          .wizard-action-dock .wizard-action-trailing .wiz-btn {
            flex: 1 1 0 !important;
            min-width: 0 !important;
            padding-right: 8px !important;
            padding-left: 8px !important;
            font-size: 12px !important;
          }
        }
      `}</style>
      <WizardActions
        onBack={() => {
          if (!actionPending.current) onBack();
        }}
        onSecondary={() => void handleSkip()}
        secondaryLabel={skipping ? "Continuing…" : "Continue Free"}
        onNext={() => void handleClaim()}
        nextLabel={starting ? "Starting Trial…" : "Start Free Trial"}
        nextDisabled={starting || skipping || unavailable}
        secondaryDisabled={starting || skipping}
        backDisabled={starting || skipping}
        showNextArrow={false}
      />
    </div>
  );
}
