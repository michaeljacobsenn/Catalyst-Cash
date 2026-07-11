import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { refreshRevenueCatCustomerInfo } from "../subscription/revenueCatCustomerInfo.js";
import { markTrialExpiryPromptShown, syncTrialLifecycle } from "../subscription/trial.js";
import PlanOptionGrid, { FALLBACK_PRO_PLAN_CHOICES } from "../tabs/proPaywall/PlanOptionGrid.js";
import { buildProPricingPresentation, type ProPlanKey, type ResolvedProPurchaseOption } from "../tabs/proPaywall/pricing.js";

const LazyProPaywall = lazy(() => import("../tabs/ProPaywall.js"));
const loadRevenueCat = () => import("../revenuecat.js");

export default function TrialExpiryPrompt() {
  const [open, setOpen] = useState(false);
  const [paywallPlan, setPaywallPlan] = useState<ProPlanKey | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<ProPlanKey>("yearly");
  const [purchaseOptions, setPurchaseOptions] = useState<ResolvedProPurchaseOption[]>([]);
  const promptMarked = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void refreshRevenueCatCustomerInfo()
      .then((customerInfo) => syncTrialLifecycle(customerInfo))
      .then(({ state, lifecycle }) => {
        if (cancelled) return;
        if (state.status === "expired" && lifecycle?.expiredAt && !lifecycle.expiryPromptShownAt) {
          setOpen(true);
        }
      })
      .catch(() => {
        // No prompt is safer than guessing when entitlement refresh is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!open || promptMarked.current) return;
    promptMarked.current = true;
    void markTrialExpiryPromptShown();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void loadRevenueCat()
      .then((mod) => mod.getProPurchaseOptions?.())
      .then((result) => {
        if (cancelled || result?.status !== "ready" || !Array.isArray(result.options)) return;
        setPurchaseOptions(result.options as ResolvedProPurchaseOption[]);
      })
      .catch(() => {
        // The shared grid keeps honest "View price" placeholders until Pro opens.
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const planChoices = useMemo(() => {
    const live = buildProPricingPresentation(purchaseOptions).byPlan;
    return FALLBACK_PRO_PLAN_CHOICES.map((fallback) => live[fallback.plan] || fallback);
  }, [purchaseOptions]);

  if (paywallPlan) {
    return (
      <Suspense fallback={null}>
        <LazyProPaywall initialPlan={paywallPlan} source="trial_expiry_prompt" onClose={() => setPaywallPlan(null)} />
      </Suspense>
    );
  }

  if (!open) return null;

  return createPortal(
    <div
      role="presentation"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100100,
        display: "grid",
        placeItems: "center",
        padding: "18px",
        background: "rgba(0,0,0,0.78)",
        backdropFilter: "blur(16px)",
        WebkitBackdropFilter: "blur(16px)",
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="trial-expiry-title"
        style={{
          width: "100%",
          maxWidth: 440,
          maxHeight: "calc(100vh - 36px)",
          overflowY: "auto",
          position: "relative",
          padding: "24px 18px 20px",
          border: `1px solid ${T.border.default}`,
          borderRadius: 22,
          background: `linear-gradient(155deg, ${T.accent.primary}0C, transparent 36%), ${T.bg.base}`,
          boxShadow: "0 26px 80px rgba(0,0,0,0.5)",
        }}
      >
        <button
          type="button"
          aria-label="Close trial expiry offer"
          onClick={() => setOpen(false)}
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            width: 44,
            height: 44,
            border: "none",
            borderRadius: 14,
            background: T.bg.card,
            color: T.text.primary,
            fontSize: 24,
            lineHeight: 1,
            cursor: "pointer",
            zIndex: 2,
          }}
        >
          &times;
        </button>

        <div style={{ paddingRight: 42 }}>
          <div style={{ color: T.accent.primary, fontFamily: T.font.mono, fontSize: 10, fontWeight: 900, letterSpacing: "0.1em", textTransform: "uppercase" }}>Trial complete</div>
          <h2 id="trial-expiry-title" style={{ margin: "7px 0 8px", color: T.text.primary, fontSize: 24, fontWeight: 900, letterSpacing: "-0.025em", lineHeight: 1.08 }}>
            Your Pro week ended without a charge.
          </h2>
        </div>
        <p style={{ margin: "0 0 17px", maxWidth: 390, color: T.text.secondary, fontSize: 12.5, lineHeight: 1.55 }}>
          You are back on Free and all of your local data is still here. If the extra depth was useful, choose the shape of Pro that fits; otherwise, close this and keep going.
        </p>

        <div style={{ marginBottom: 10, color: T.text.dim, fontFamily: T.font.mono, fontSize: 9.5, fontWeight: 850, letterSpacing: "0.08em", textTransform: "uppercase" }}>Choose a plan to review</div>
        <PlanOptionGrid
          compact
          plans={planChoices}
          selectedPlan={selectedPlan}
          onSelect={(plan) => {
            setSelectedPlan(plan);
            setOpen(false);
            setPaywallPlan(plan);
          }}
        />

        <p style={{ margin: "2px 0 0", color: T.text.muted, fontSize: 10.5, lineHeight: 1.45, textAlign: "center" }}>
          Selecting a plan opens the Pro screen with current App Store pricing and terms. Nothing is purchased from this popup.
        </p>
      </section>
    </div>,
    document.body
  );
}
