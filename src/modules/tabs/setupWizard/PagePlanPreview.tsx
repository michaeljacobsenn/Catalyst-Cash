import { useEffect, useMemo, useRef } from "react";
import type { Card, CatalystCashConfig, OnboardingProfile, Renewal, UserIntentId } from "../../../types/index.js";
import { buildSetupReceipt } from "../../dashboard/setupReceiptModel.js";
import { localIsoDate } from "../../dateHelpers.js";
import { getPrimaryIntent } from "../../onboarding/intents.js";
import { T } from "../../constants.js";
import { trackInteraction } from "../../funnelAnalytics.js";
import { Zap } from "../../icons.js";
import UiGlyph from "../../UiGlyph.js";
import { NavRow } from "./primitives.js";

interface PagePlanPreviewProps {
  profile: OnboardingProfile | null;
  financialConfig: Partial<CatalystCashConfig>;
  cards: Card[];
  renewals: Renewal[];
  preferredName?: string;
  reducedMotion?: boolean;
  exposureId: string;
  selectedActionId?: UserIntentId | null;
  onSelectAction?: (intentId: UserIntentId) => void;
  onNext: () => void;
  onBack: () => void;
}

export function PagePlanPreview({
  profile,
  financialConfig,
  cards,
  renewals,
  preferredName,
  exposureId,
  selectedActionId,
  onSelectAction,
  onNext,
  onBack,
}: PagePlanPreviewProps) {
  const personalValueTrackedRef = useRef(false);
  const focusChoiceRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const receipt = useMemo(
    () => buildSetupReceipt({
      profile,
      financialConfig,
      cards,
      renewals,
      today: localIsoDate(),
      selectedActionId,
    }),
    [cards, financialConfig, profile, renewals, selectedActionId]
  );
  const quality = receipt.quality;
  const numericCards = quality.numericCount;
  const name = String(preferredName || "").trim();
  const primaryIntent = getPrimaryIntent(profile);
  const focusGoals = receipt.goals.filter((goal) => goal.id !== "explore");
  const selectedGoalsHeading = focusGoals.length === 1 ? "Selected Goal" : "Selected Goals";
  const selectedGoalsLabel = focusGoals.length === 1
    ? focusGoals[0]?.label || "Explore Your Finances"
    : focusGoals.length > 1
      ? `${focusGoals.length} Goals Selected`
      : receipt.goals[0]?.label || "Explore Your Finances";

  const moveFocusChoice = (nextIndex: number) => {
    const nextGoal = focusGoals[nextIndex];
    if (!nextGoal || !onSelectAction) return;
    focusChoiceRefs.current[nextIndex]?.focus();
    onSelectAction(nextGoal.id);
  };

  useEffect(() => {
    void trackInteraction("setup_plan_preview_shown", {
      source: "onboarding",
      exposureId,
      intentCount: profile?.intents?.length || 0,
      numericCards,
    });
  }, [exposureId, numericCards, profile?.intents?.length]);

  useEffect(() => {
    if (!quality.personalValueReady || personalValueTrackedRef.current) return;
    personalValueTrackedRef.current = true;
    void trackInteraction("setup_personal_value_shown", {
      source: "onboarding",
      exposureId,
      intentCount: profile?.intents?.length || 0,
      numericCards,
      ...(primaryIntent ? { primaryIntent } : {}),
    });
  }, [exposureId, numericCards, primaryIntent, profile?.intents?.length, quality.personalValueReady]);

  return (
    <div>
      <section
        aria-labelledby="setup-receipt-title"
        data-personal-value-ready={quality.personalValueReady ? "true" : "false"}
        style={{
          marginBottom: 18,
          padding: "11px 0 17px",
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h2 id="setup-receipt-title" style={{ minWidth: 0, margin: 0, color: T.text.primary, fontSize: 18, fontWeight: 900, overflowWrap: "anywhere" }}>
            {name ? `${name}'s Setup Summary` : "Setup Summary"}
          </h2>
          <span style={{ color: T.status.green, fontSize: 11.5, fontWeight: 800 }}>
            Saved on This Device
          </span>
        </div>

        {receipt.startingPriority ? (
          <section
            aria-labelledby="starting-priority-title"
            style={{
              marginTop: 14,
              padding: "14px 0 15px 13px",
              borderLeft: `2px solid ${T.accent.primary}`,
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
            }}
          >
            <div style={{ color: T.accent.primary, fontSize: 11.5, fontWeight: 850 }}>
              Starting Priority
            </div>
            <h3 id="starting-priority-title" style={{ margin: "6px 0 0", color: T.text.primary, fontSize: 17, fontWeight: 900, lineHeight: 1.28, overflowWrap: "anywhere" }}>
              {receipt.startingPriority.title}
            </h3>
            {receipt.startingPriority.metric ? (
              <strong style={{ display: "block", marginTop: 5, color: T.accent.primary, fontSize: 21, fontWeight: 900, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>
                {receipt.startingPriority.metric}
              </strong>
            ) : null}
            <p style={{ margin: "7px 0 0", color: T.text.secondary, fontSize: 12.5, lineHeight: 1.5, overflowWrap: "anywhere" }}>
              {receipt.startingPriority.body}
            </p>
            {receipt.startingPriority.footnote ? (
              <p style={{ margin: "6px 0 0", color: T.text.dim, fontSize: 11.5, lineHeight: 1.45 }}>
                {receipt.startingPriority.footnote}
              </p>
            ) : null}
          </section>
        ) : null}

        <dl style={{ display: "grid", gap: 0, margin: "15px 0 0", borderTop: `1px solid ${T.border.subtle}` }}>
          <div style={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", alignItems: "start", gap: 12, padding: "10px 0", borderBottom: `1px solid ${T.border.subtle}` }}>
            <dt style={{ color: T.text.dim, fontSize: 11.5, fontWeight: 800 }}>{selectedGoalsHeading}</dt>
            <dd style={{ margin: 0, color: T.text.primary, fontSize: 12.5, fontWeight: 800, lineHeight: 1.45 }}>
              {selectedGoalsLabel}
            </dd>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", alignItems: "start", gap: 12, padding: "10px 0" }}>
            <dt style={{ color: T.text.dim, fontSize: 11.5, fontWeight: 800 }}>Included Details</dt>
            <dd style={{ display: "flex", flexWrap: "wrap", gap: "4px 10px", margin: 0, color: T.text.secondary, fontSize: 12, lineHeight: 1.45 }}>
              {(receipt.includedDetails.length > 0 ? receipt.includedDetails : ["No Amounts Added Yet"]).map((detail) => (
                <span key={detail}>{detail}</span>
              ))}
            </dd>
          </div>
        </dl>
      </section>

      {focusGoals.length > 1 ? (
        <fieldset style={{ minWidth: 0, margin: "0 0 18px", padding: 0, border: 0 }}>
          <legend id="first-audit-focus-label" style={{ padding: 0, color: T.text.primary, fontSize: 14, fontWeight: 850 }}>Choose Your First Audit Focus</legend>
          <div role="radiogroup" aria-labelledby="first-audit-focus-label" style={{ display: "grid", gap: 8, marginTop: 10 }}>
            {focusGoals.map((goal, index) => {
              const selected = receipt.selectedFocusId === goal.id;
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!onSelectAction}
                  key={goal.id}
                  className="wiz-tap"
                  ref={(node) => {
                    focusChoiceRefs.current[index] = node;
                  }}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => onSelectAction?.(goal.id)}
                  onKeyDown={(event) => {
                    let nextIndex: number | null = null;
                    if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = (index + 1) % focusGoals.length;
                    if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = (index - 1 + focusGoals.length) % focusGoals.length;
                    if (event.key === "Home") nextIndex = 0;
                    if (event.key === "End") nextIndex = focusGoals.length - 1;
                    if (nextIndex == null) return;
                    event.preventDefault();
                    moveFocusChoice(nextIndex);
                  }}
                  style={{
                    width: "100%",
                    minHeight: 48,
                    padding: "9px 12px",
                    borderRadius: 10,
                    border: `1px solid ${selected ? T.accent.primary : T.border.subtle}`,
                    background: selected ? T.accent.primaryDim : "transparent",
                    color: selected ? T.text.primary : T.text.secondary,
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    cursor: onSelectAction ? "pointer" : "default",
                    boxSizing: "border-box",
                    textAlign: "left",
                    fontFamily: T.font.sans,
                  }}
                >
                  <UiGlyph glyph={goal.glyph} size={15} color={T.accent.primary} />
                  <span style={{ fontSize: 12.5, fontWeight: 800 }}>{goal.label}</span>
                </button>
              );
            })}
          </div>
          <p style={{ margin: "8px 0 0", color: T.text.dim, fontSize: 11.5, lineHeight: 1.4 }}>
            All selected goals stay in your plan.
          </p>
        </fieldset>
      ) : null}

      <section
        aria-labelledby="first-move-title"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: 20,
          padding: "4px 0 15px",
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <div style={{ width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", flexShrink: 0, background: T.accent.primaryDim }}>
          <Zap aria-hidden="true" size={18} color={T.accent.primary} strokeWidth={2.3} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ color: T.accent.primary, fontSize: 11.5, fontWeight: 850 }}>
            First Move
          </div>
          <h3 id="first-move-title" style={{ margin: "4px 0 0", color: T.text.primary, fontSize: 16, fontWeight: 900 }}>
            Run Your First Audit
          </h3>
          <p style={{ margin: "5px 0 0", color: T.text.secondary, fontSize: 12.5, lineHeight: 1.45 }}>
            Check your starting point and get one ranked recommendation.
          </p>
        </div>
      </section>

      <NavRow onBack={onBack} onNext={onNext} nextLabel="Continue" />
    </div>
  );
}
