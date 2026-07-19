import { T } from "../../constants.js";
import TrustSummarySheet from "../../trust/TrustSummarySheet.js";
import PlanOptionGrid from "./PlanOptionGrid.js";
import type { ProPlanKey, ProPlanPresentation } from "./pricing.js";

interface PurchaseSectionProps {
  plans: ProPlanPresentation[];
  selectedPlan: ProPlanKey | null;
  selectedPlanCopy: ProPlanPresentation | null;
  purchasing: boolean;
  onSelect: (plan: ProPlanKey) => void;
  onPurchase: () => void;
  onRestore: () => void;
}

export default function PurchaseSection({
  plans,
  selectedPlan,
  selectedPlanCopy,
  purchasing,
  onSelect,
  onPurchase,
  onRestore,
}: PurchaseSectionProps) {
  return (
    <section aria-label="Choose a Pro plan" data-paywall-purchase-section="true">
      <PlanOptionGrid plans={plans} selectedPlan={selectedPlan} onSelect={onSelect} />

      <p
        data-selected-plan-note="true"
        style={{
          margin: "-2px 2px 18px",
          color: T.text.secondary,
          fontSize: 11.5,
          lineHeight: 1.5,
        }}
      >
        {selectedPlanCopy?.note || "Choose a plan to review its exact price, billing cadence, and purchase terms. Nothing is preselected."}
      </p>

      {selectedPlanCopy ? <div
        data-selected-plan-summary="true"
        style={{
          padding: "16px 0 0",
          borderTop: `1px solid ${T.border.subtle}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: T.text.dim, fontSize: 11, fontWeight: 750 }}>Selected plan</div>
            <div
              style={{
                marginTop: 4,
                color: T.text.primary,
                fontSize: 16,
                fontWeight: 850,
                fontVariantNumeric: "tabular-nums",
                letterSpacing: "-0.015em",
              }}
            >
              {selectedPlanCopy.selectedPrice}
            </div>
          </div>
          <div style={{ maxWidth: 190, color: T.text.secondary, fontSize: 11, lineHeight: 1.45, textAlign: "right" }}>
            {selectedPlanCopy.selectedMeta}
          </div>
        </div>

        <p style={{ margin: "12px 0 14px", color: T.text.secondary, fontSize: 12, lineHeight: 1.5 }}>
          {selectedPlanCopy.purchaseSummary}
        </p>

      </div> : null}

      <TrustSummarySheet surface="paywall" compact />

      <button
        type="button"
        data-paywall-primary-cta="true"
        onClick={onPurchase}
        disabled={!selectedPlanCopy || purchasing}
        style={{
          width: "100%",
          minHeight: 50,
          marginTop: 16,
          padding: "13px 18px",
          border: `1px solid ${T.accent.primarySoft}`,
          borderRadius: 12,
          background: T.accent.primaryDeep,
          boxShadow: T.shadow.sm,
          color: T.accent.onPrimary,
          fontFamily: T.font.sans,
          fontSize: 14.5,
          fontWeight: 850,
          letterSpacing: "-0.01em",
          cursor: !selectedPlanCopy ? "not-allowed" : purchasing ? "wait" : "pointer",
          opacity: !selectedPlanCopy || purchasing ? 0.65 : 1,
        }}
      >
        {!selectedPlanCopy
          ? "Choose a plan to continue"
          : purchasing
            ? `Starting ${selectedPlanCopy.shortName.toLowerCase()} plan...`
            : selectedPlanCopy.cta}
      </button>

      <div style={{ textAlign: "center" }}>
        <button
          type="button"
          onClick={onRestore}
          style={{
            minHeight: 44,
            padding: "10px 16px",
            border: "none",
            background: "transparent",
            color: T.text.secondary,
            fontSize: 12.5,
            fontWeight: 650,
            cursor: "pointer",
          }}
        >
          Restore Purchases
        </button>
      </div>

      <p
        style={{
          margin: "5px 8px 0",
          color: T.text.muted,
          fontSize: 10,
          lineHeight: 1.5,
          letterSpacing: "0.01em",
          textAlign: "center",
        }}
      >
        {selectedPlanCopy?.legal || "No plan is selected. Choosing a plan only reveals its terms; it does not start a purchase."}
      </p>
    </section>
  );
}
