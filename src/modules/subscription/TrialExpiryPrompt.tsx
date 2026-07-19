import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { refreshRevenueCatCustomerInfo } from "../subscription/revenueCatCustomerInfo.js";
import { markTrialExpiryPromptShown, syncTrialLifecycle } from "../subscription/trial.js";
import { FALLBACK_PRO_PLAN_CHOICES, type ProPlanChoice } from "../tabs/proPaywall/PlanOptionGrid.js";
import { buildProPricingPresentation, type ProPlanKey, type ResolvedProPurchaseOption } from "../tabs/proPaywall/pricing.js";

const LazyProPaywall = lazy(() => import("../tabs/ProPaywall.js"));
const loadRevenueCat = () => import("../revenuecat.js");

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const PLAN_COPY: Record<ProPlanKey, { name: string; cadence: string }> = {
  monthly: { name: "Monthly", cadence: "Billed monthly" },
  yearly: { name: "Annual", cadence: "Billed annually" },
  lifetime: { name: "Lifetime", cadence: "One-time purchase" },
};

function FlatPlanList({ plans, onSelect }: { plans: ProPlanChoice[]; onSelect: (plan: ProPlanKey) => void }) {
  return (
    <div
      data-trial-expiry-plan-list="flat"
      style={{
        margin: "20px 0 18px",
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      {plans.map((pricing, index) => {
        const copy = PLAN_COPY[pricing.plan];
        const isYearly = pricing.plan === "yearly";
        const annualSavingsLabel = isYearly ? pricing.savingsLabel : null;
        return (
          <button
            type="button"
            key={pricing.plan}
            aria-label={`${copy.name} plan`}
            onClick={() => onSelect(pricing.plan)}
            style={{
              width: "100%",
              minHeight: 72,
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 18,
              padding: "14px 4px",
              border: "none",
              borderTop: index > 0 ? `1px solid ${T.border.subtle}` : "none",
              background: annualSavingsLabel ? `${T.status.green}0A` : "transparent",
              color: T.text.primary,
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 850, letterSpacing: "-0.01em" }}>{copy.name}</span>
                {annualSavingsLabel ? (
                  <span
                    style={{
                      padding: "3px 7px",
                      borderRadius: 999,
                      background: `${T.status.green}16`,
                      color: T.status.green,
                      fontSize: 9.5,
                      fontWeight: 800,
                      lineHeight: 1.2,
                    }}
                  >
                    {annualSavingsLabel}
                  </span>
                ) : null}
              </span>
              <span style={{ display: "block", marginTop: 4, color: T.text.dim, fontSize: 11.5, lineHeight: 1.35 }}>
                {copy.cadence}
              </span>
            </span>
            <span style={{ minWidth: 82, textAlign: "right" }}>
              <span
                style={{
                  display: "block",
                  color: annualSavingsLabel ? T.status.green : T.text.primary,
                  fontSize: 16,
                  fontWeight: 850,
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: "-0.02em",
                  whiteSpace: "nowrap",
                }}
              >
                {pricing.priceString}
              </span>
              {isYearly && pricing.monthlyEquivalent ? (
                <span style={{ display: "block", marginTop: 4, color: T.text.dim, fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}>
                  {pricing.monthlyEquivalent}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default function TrialExpiryPrompt() {
  const [open, setOpen] = useState(false);
  const [paywallPlan, setPaywallPlan] = useState<ProPlanKey | null>(null);
  const [purchaseOptions, setPurchaseOptions] = useState<ResolvedProPurchaseOption[]>([]);
  const promptMarked = useRef(false);
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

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
        // The flat list keeps honest "View price" placeholders until Pro opens.
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusHandle = window.setTimeout(() => {
      (closeButtonRef.current || dialogRef.current)?.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;
      if (!dialogRef.current.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusHandle);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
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
        padding: 18,
        background: "rgba(0,0,0,0.78)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trial-expiry-title"
        aria-describedby="trial-expiry-description"
        tabIndex={-1}
        style={{
          width: "100%",
          maxWidth: 420,
          maxHeight: "calc(100vh - 36px)",
          overflowY: "auto",
          position: "relative",
          padding: "25px 20px 20px",
          border: `1px solid ${T.border.default}`,
          borderRadius: 20,
          background: T.bg.card,
          boxShadow: "0 26px 80px rgba(0,0,0,0.5)",
          outline: "none",
        }}
      >
        <button
          ref={closeButtonRef}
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
            borderRadius: "50%",
            background: "transparent",
            color: T.text.secondary,
            fontSize: 24,
            lineHeight: 1,
            cursor: "pointer",
          }}
        >
          &times;
        </button>

        <div style={{ paddingRight: 42 }}>
          <h2
            id="trial-expiry-title"
            style={{
              margin: 0,
              color: T.text.primary,
              fontSize: 24,
              fontWeight: 900,
              letterSpacing: "-0.025em",
              lineHeight: 1.1,
            }}
          >
            Your Pro Week Ended Without a Charge
          </h2>
        </div>
        <p id="trial-expiry-description" style={{ margin: "11px 0 0", maxWidth: 360, color: T.text.secondary, fontSize: 12.5, lineHeight: 1.55 }}>
          You are back on Free with all your local data intact; choose Pro only if the extra depth was useful.
        </p>

        <FlatPlanList
          plans={planChoices}
          onSelect={(plan) => {
            setOpen(false);
            setPaywallPlan(plan);
          }}
        />

        <p style={{ margin: 0, color: T.text.muted, fontSize: 10.5, lineHeight: 1.45, textAlign: "center" }}>
          Selecting a plan opens the Pro screen. Nothing is purchased here.
        </p>
      </section>
    </div>,
    document.body
  );
}
