// ═══════════════════════════════════════════════════════════════
// PRO PAYWALL — Unified upgrade sheet for Catalyst Cash
// Shows Pro value, pricing, and purchase entry points.
// Only visible when shouldShowGating() returns true.
// ═══════════════════════════════════════════════════════════════
import type { PointerEvent, TouchEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { T } from "../constants.js";
import { LEDGER_PREVIEW_TELEMETRY_KEY } from "./transactionFeed/ledgerPreviewTelemetry.js";
import { getPaywallConfig } from "../appConfig.js";
import { type ExperimentArm, getExperimentArm } from "../experiments.js";
import { Shield, Sparkles } from "../icons.js";
import { haptic } from "../haptics.js";
import { log } from "../logger.js";
import PaywallProofHeader from "./PaywallProofHeader.js";
import { PAYWALL_CONTEXT, PRO_VALUE_PILLARS, orderUnlocksForDisplay } from "./proPaywall/copy.js";
import { usePaywallPersonalization } from "./proPaywall/intentOrder.js";
import PlanOptionGrid from "./proPaywall/PlanOptionGrid.js";
import {
  buildProPricingPresentation,
  type ProPlanKey,
  type ResolvedProPurchaseOption,
} from "./proPaywall/pricing.js";
import {
  TrialExpiryProofSummary,
  TrialOfferCard,
  useTrialExpiryProof,
} from "./proPaywall/TrialExperience.js";
import { qualifiesFoundMoneyProof } from "../valueProof/qualification.js";
import TrustSummarySheet from "../trust/TrustSummarySheet.js";
import { Card } from "../ui.js";
import { db } from "../utils.js";
import { useValueProof } from "../valueProof/useValueProof.js";

const loadRevenueCat = () => import("../revenuecat.js");
import { trackFunnel, trackPaywallView, trackPlaidTelemetry } from "../funnelAnalytics.js";


interface ProPaywallProps {
  onClose: () => void;
  source?: string;
  initialPlan?: ProPlanKey;
}

interface LocalToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
  info?: (message: string) => void;
}

type PlanKey = ProPlanKey;
type PaywallLayoutVariant = "feature_led" | "proof_led";
type PricingStatus = "loading" | "ready" | "unavailable" | "unsupported";

function getDaysSinceLedgerPreview(seenAt: unknown) {
  const timestamp = Number(seenAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return undefined;
  return Math.max(0, Math.floor((Date.now() - timestamp) / (24 * 60 * 60 * 1000)));
}

export async function trackLedgerPreviewUpgrade(plan: PlanKey) {
  try {
    const previewState = await db.get(LEDGER_PREVIEW_TELEMETRY_KEY).catch(() => null) as { seenAt?: unknown } | null;
    await trackPlaidTelemetry("ledger_preview_upgraded", {
      tierBefore: "free",
      plan,
      surface: "ledger",
      priorEventSeen: Boolean(previewState?.seenAt),
      daysSincePreview: getDaysSinceLedgerPreview(previewState?.seenAt),
    });
  } catch {
    // Ledger upgrade attribution is best-effort and must not affect purchase flow.
  }
}

function resolveRequestedVariant(value: unknown): PaywallLayoutVariant {
  return value === "proof_led" ? "proof_led" : "feature_led";
}

export default function ProPaywall({ onClose, source = "default", initialPlan = "yearly" }: ProPaywallProps) {
  const [plan, setPlan] = useState<PlanKey>(initialPlan);
  const [pricingStatus, setPricingStatus] = useState<PricingStatus>("loading");
  const [purchaseOptions, setPurchaseOptions] = useState<ResolvedProPurchaseOption[]>([]);
  const [purchasing, setPurchasing] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [closing, setClosing] = useState(false);
  const dragStartY = useRef<number | null>(null);
  const dragStartTime = useRef(0);
  const dragOffset = useRef(0);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const paywallViewTrackedRef = useRef(false);
  const pricingRequestRef = useRef(0);
  const appWindow = window as Window & { toast?: LocalToastApi };
  const baseContext = PAYWALL_CONTEXT[source as keyof typeof PAYWALL_CONTEXT] || PAYWALL_CONTEXT.default;
  const paywallConfig = getPaywallConfig();
  const paywallPersonalization = usePaywallPersonalization(paywallConfig);
  const context = useMemo(
    () => paywallPersonalization.highlight ? { ...baseContext, highlight: paywallPersonalization.highlight } : baseContext,
    [baseContext, paywallPersonalization.highlight]
  );
  const [paywallExperimentArm, setPaywallExperimentArm] = useState<ExperimentArm | "loading">(
    paywallConfig.layoutVariant === "proof_led" ? "loading" : "off"
  );
  const valueProof = useValueProof();
  const trialExpiryProof = useTrialExpiryProof(valueProof.display, valueProof.loading);
  const experimentResolving = paywallConfig.layoutVariant === "proof_led" && paywallExperimentArm === "loading";
  // Variant resolution order: kill switch in getPaywallConfig -> explicit feature_led -> experiment bucket -> proof qualification.
  const requestedVariant = resolveRequestedVariant(
    paywallConfig.layoutVariant === "proof_led" && paywallExperimentArm !== "control" && !experimentResolving ? "proof_led" : "feature_led"
  );
  const proofQualifies = requestedVariant === "proof_led" && qualifiesFoundMoneyProof(valueProof, paywallConfig.proofThresholds);
  const effectiveLayoutVariant: PaywallLayoutVariant = trialExpiryProof || proofQualifies ? "proof_led" : "feature_led";
  const paywallViewReady = paywallPersonalization.ready && !experimentResolving && !valueProof.loading && trialExpiryProof !== undefined;
  const orderedProUnlocks = useMemo(() => orderUnlocksForDisplay(paywallPersonalization.order), [paywallPersonalization.order]);
  const pricingPresentation = useMemo(() => buildProPricingPresentation(purchaseOptions), [purchaseOptions]);
  const availablePlans = useMemo(() => pricingPresentation.plans.map(item => item.plan), [pricingPresentation.plans]);
  const selectedPlanCopy = pricingPresentation.byPlan[plan] || null;

  const refreshPricing = useCallback(async () => {
    const requestId = ++pricingRequestRef.current;
    setPricingStatus("loading");
    setPurchaseOptions([]);
    try {
      const mod = await loadRevenueCat();
      const result = await mod.getProPurchaseOptions?.();
      if (pricingRequestRef.current !== requestId) return;
      const options = Array.isArray(result?.options) ? result.options as ResolvedProPurchaseOption[] : [];
      const presentation = buildProPricingPresentation(options);
      if (result?.status === "ready" && presentation.plans.length > 0) {
        setPurchaseOptions(options);
        setPricingStatus("ready");
        return;
      }
      setPricingStatus(result?.status === "unsupported" ? "unsupported" : "unavailable");
    } catch {
      if (pricingRequestRef.current === requestId) setPricingStatus("unavailable");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (paywallConfig.layoutVariant !== "proof_led") {
      setPaywallExperimentArm("off");
      return () => {
        cancelled = true;
      };
    }
    setPaywallExperimentArm("loading");
    getExperimentArm("paywallProofLed")
      .then((arm) => {
        if (!cancelled) setPaywallExperimentArm(arm);
      })
      .catch(() => {
        if (!cancelled) setPaywallExperimentArm("off");
      });
    return () => {
      cancelled = true;
    };
  }, [paywallConfig.layoutVariant]);

  useEffect(() => {
    if (!paywallViewReady || paywallViewTrackedRef.current) return;
    paywallViewTrackedRef.current = true;
    const experimentArm = paywallExperimentArm === "loading" ? "off" : paywallExperimentArm;
    const personalizationContext = paywallPersonalization.applied ? { source, experimentArm, intentOrderApplied: true } : { source, experimentArm };
    void trackPaywallView(
      effectiveLayoutVariant,
      requestedVariant === effectiveLayoutVariant
        ? personalizationContext
        : { ...personalizationContext, requestedVariant }
    );
  }, [effectiveLayoutVariant, paywallExperimentArm, paywallPersonalization.applied, paywallViewReady, requestedVariant, source]);

  useEffect(() => {
    void refreshPricing();
    return () => {
      pricingRequestRef.current += 1;
    };
  }, [refreshPricing]);

  useEffect(() => {
    if (availablePlans.length > 0 && !availablePlans.includes(plan)) {
      setPlan(availablePlans.includes("yearly") ? "yearly" : availablePlans[0] as PlanKey);
    }
  }, [availablePlans, plan]);

  const handleClose = useCallback(() => {
    setClosing(true);
    setTimeout(onClose, 250);
  }, [onClose]);

  const resetDrag = useCallback(() => {
    dragStartY.current = null;
    dragStartTime.current = 0;
    dragOffset.current = 0;
    setDragY(0);
  }, []);

  const beginDrag = useCallback((clientY: number, eventTime: number) => {
    if (closing) return;
    dragStartY.current = clientY;
    dragStartTime.current = eventTime || performance.now();
    dragOffset.current = 0;
  }, [closing]);

  const updateDrag = useCallback((clientY: number) => {
    if (dragStartY.current === null) return 0;
    const delta = Math.max(0, clientY - dragStartY.current);
    dragOffset.current = delta;
    setDragY(delta);
    return delta;
  }, []);

  const finishDrag = useCallback((eventTime: number) => {
    if (dragStartY.current === null) return;
    const elapsed = Math.max(1, (eventTime || performance.now()) - dragStartTime.current);
    const velocity = dragOffset.current / elapsed;
    if (dragOffset.current > 92 || (dragOffset.current > 46 && velocity > 0.45)) {
      handleClose();
    } else {
      resetDrag();
    }
  }, [handleClose, resetDrag]);

  const onDragStart = useCallback((e: PointerEvent<HTMLDivElement>) => {
    beginDrag(e.clientY, e.timeStamp);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, [beginDrag]);

  const onDragMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const delta = updateDrag(e.clientY);
    if (delta > 0) e.preventDefault();
  }, [updateDrag]);

  const onDragEnd = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    finishDrag(e.timeStamp);
  }, [finishDrag]);

  const onTouchStart = useCallback((e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    beginDrag(touch.clientY, e.timeStamp);
  }, [beginDrag]);

  const onTouchMove = useCallback((e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    const delta = updateDrag(touch.clientY);
    if (delta > 0) e.preventDefault();
  }, [updateDrag]);

  const onTouchEnd = useCallback((e: TouchEvent<HTMLDivElement>) => {
    finishDrag(e.timeStamp);
  }, [finishDrag]);

  const handlePurchase = async () => {
    if (!selectedPlanCopy) return;
    haptic.medium();
    setPurchasing(true);
    try {
      const { purchaseProPlan } = await loadRevenueCat();
      const purchaseDisplayedOption = purchaseProPlan as unknown as (selection: {
        plan: PlanKey;
        purchaseToken: string;
        productId: string;
      }) => Promise<boolean | null | { status: string }>;
      const result = await purchaseDisplayedOption({
        plan,
        purchaseToken: selectedPlanCopy.option.purchaseToken,
        productId: selectedPlanCopy.option.product.identifier,
      });
      if (result === true) {
        appWindow.toast?.success?.("Welcome to Catalyst Cash Pro!");
        void trackFunnel("converted", { source, plan });
        void import("../subscription/trial.js").then((mod) => mod.trackTrialConversion(source));
        if (source === "ledger") {
          void trackLedgerPreviewUpgrade(plan);
        }
        onClose();
      } else if (result && typeof result === "object" && result.status === "pricing_changed") {
        appWindow.toast?.info?.("App Store pricing changed. Review the refreshed terms before purchasing.");
        await refreshPricing();
      } else if (result === null) {
        appWindow.toast?.info?.("In-App Purchases are only available in the iOS app.");
      }
    } catch (e) {
      void log.error("subscription", "Pro purchase failed", e);
    } finally {
      setPurchasing(false);
    }
  };

  const handleRestore = async () => {
    haptic.light();
    const { restorePurchases } = await loadRevenueCat();
    const success = await restorePurchases();
    if (success === true) {
      appWindow.toast?.success?.("Purchases restored successfully. Welcome to Pro!");
      void trackFunnel("pro_unlocked");
      handleClose();
    } else if (success === null) {
      appWindow.toast?.info?.("In-App Purchases are only available in the iOS app.");
    } else {
      appWindow.toast?.error?.("No active Pro subscription found to restore.");
    }
  };

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 99999,
        background: "rgba(0,0,0,0.78)",
        backdropFilter: "blur(18px)",
        WebkitBackdropFilter: "blur(18px)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        animation: closing ? "fadeOut 0.25s ease forwards" : "fadeIn 0.2s ease",
        overscrollBehavior: "none",
      }}
      onClick={handleClose}
    >
      <style>{`
@keyframes fadeInUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }
@keyframes fadeOut { to { opacity: 0; } }
@keyframes slideDown { to { transform: translateY(100%); } }
        `}</style>
      <div
        ref={sheetRef}
        onClick={e => e.stopPropagation()}
        className="scroll-area"
        style={{
          width: "100%",
          maxWidth: 520,
          maxHeight: "94vh",
          overflowY: "auto",
          pointerEvents: "auto",
          position: "relative",
          background: `linear-gradient(180deg, ${T.accent.primary}08, transparent 190px), ${T.bg.base}`,
          borderRadius: "22px 22px 0 0",
          border: `1px solid ${T.border.subtle}`,
          borderBottom: "none",
          padding: "22px 22px calc(env(safe-area-inset-bottom, 24px) + 28px)",
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragY > 0 ? "none" : "transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)",
          animation: closing
            ? "slideDown 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards"
            : "slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)",
          opacity: dragY > 0 ? Math.max(0.5, 1 - dragY / 400) : 1,
        }}
      >
        {/* Drag handle — always accepts swipe-down to close, regardless of scroll position */}
        <div
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={resetDrag}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          style={{
            position: "relative",
            margin: "-22px -22px 12px",
            padding: "14px 22px 8px",
            touchAction: "none",
            cursor: "grab",
          }}
          aria-hidden="true"
        >
          <div
            style={{
              width: 36,
              height: 4,
              borderRadius: 2,
              background: T.text.muted,
              margin: "0 auto",
              opacity: 0.4,
            }}
          />
        </div>

        {/* Close X button */}
        <button type="button"
          onClick={handleClose}
          style={{
            position: "absolute",
            top: 16,
            right: 16,
            width: 40,
            minWidth: 40,
            height: 40,
            minHeight: 40,
            borderRadius: 16,
            background: "transparent",
            border: "none",
            color: T.text.secondary,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 2,
            fontSize: 18,
            lineHeight: 1,
            fontWeight: 300,
          }}
          aria-label="Close"
        >
          &times;
        </button>

        {effectiveLayoutVariant === "proof_led" ? (
          <>
            <PaywallProofHeader
              display={trialExpiryProof?.display || valueProof.display}
              headlineTemplates={[paywallConfig.headline, valueProof.config?.copyTemplates?.paywall]}
              subheadline={paywallConfig.subheadline}
              annualPrice={pricingPresentation.annualProofPrice}
            />
            {trialExpiryProof ? <TrialExpiryProofSummary proof={trialExpiryProof} /> : null}
          </>
        ) : (
          <>
        {/* Hero */}
        <div style={{ textAlign: "center", marginBottom: 18, padding: "0 10px" }}>
          <div
            style={{
              width: 42,
              height: 42,
              margin: "0 auto 12px",
              borderRadius: 14,
              background: "transparent",
              border: `1px solid ${T.accent.primary}24`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Sparkles size={19} color={T.accent.primary} />
          </div>
          <div
            style={{
              fontSize: 10,
              fontWeight: 900,
              color: T.accent.primary,
              letterSpacing: "0.12em",
              fontFamily: T.font.mono,
              marginBottom: 8,
            }}
          >
            {context.eyebrow}
          </div>
          <h2 style={{ fontSize: 25, fontWeight: 880, letterSpacing: 0, margin: "0 0 9px", color: T.text.primary, lineHeight: 1.08 }}>
            {context.title}
          </h2>
          <p style={{ fontSize: 13, color: T.text.secondary, margin: "0 0 12px", lineHeight: 1.55, maxWidth: 390, marginInline: "auto" }}>
            {context.body}
          </p>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "6px 2px",
              borderRadius: 0,
              background: "transparent",
              borderTop: `1px solid ${T.accent.primary}42`,
              borderBottom: `1px solid ${T.accent.primary}42`,
              fontSize: 11,
              fontWeight: 800,
              color: T.accent.primary,
              fontFamily: T.font.mono,
            }}
          >
            <Shield size={13} color={T.accent.primary} />
            Pro unlocks capacity, depth, and continuity
          </div>
          <div
            style={{
              marginTop: 10,
              fontSize: 11,
              color: T.text.secondary,
              lineHeight: 1.45,
              maxWidth: 330,
              marginInline: "auto",
            }}
          >
            {context.highlight}
          </div>
        </div>

        <div style={{ display: "grid", gap: 0, marginBottom: 18, borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}` }}>
          {PRO_VALUE_PILLARS.map((pillar, index) => (
            <div
              key={pillar.title}
              style={{
                padding: "14px 0",
                borderTop: index === 0 ? "none" : `1px solid ${T.border.subtle}`,
                animation: `fadeInUp .28s ease-out ${index * 0.04}s both`,
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                {(() => {
                  const Icon = pillar.icon;
                  return (
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 0,
                    background: "transparent",
                    border: "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Icon size={16} color={T.accent.primary} />
                </div>
                  );
                })()}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, marginBottom: 4 }}>
                    {pillar.title}
                  </div>
                  <div style={{ fontSize: 11.5, lineHeight: 1.5, color: T.text.secondary }}>
                    {pillar.detail}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
          </>
        )}

        {!trialExpiryProof ? (
          <TrialOfferCard
            source={source}
            valueProof={valueProof.display}
            onStarted={() => {
              appWindow.toast?.success?.("Your 7-day Pro trial is active. No card, no auto-renew.");
              onClose();
            }}
          />
        ) : null}

        {pricingStatus !== "ready" || !selectedPlanCopy ? (
          <Card
            data-paywall-pricing-state={pricingStatus}
            style={{
              marginBottom: 16,
              padding: "18px 0 14px",
              background: "transparent",
              border: "none",
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              borderRadius: 0,
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 850, color: T.text.primary }}>
              {pricingStatus === "loading" ? "Loading App Store pricing…" : "App Store pricing unavailable"}
            </div>
            <div style={{ margin: "7px auto 14px", maxWidth: 360, fontSize: 11.5, lineHeight: 1.5, color: T.text.secondary }}>
              {pricingStatus === "unsupported"
                ? "Open Catalyst Cash on iOS to view your current App Store price."
                : pricingStatus === "loading"
                  ? "Checking the current products and terms from Apple."
                  : "Check your connection and retry. No purchase can start until Apple returns the current product terms."}
            </div>
            <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                data-paywall-purchase-disabled="true"
                disabled
                style={{
                  minHeight: 44,
                  padding: "10px 16px",
                  border: `1px solid ${T.border.subtle}`,
                  background: T.bg.card,
                  color: T.text.muted,
                  fontWeight: 750,
                  cursor: "not-allowed",
                  opacity: 0.7,
                }}
              >
                Purchase unavailable
              </button>
              {pricingStatus === "unavailable" ? (
                <button
                  type="button"
                  onClick={() => void refreshPricing()}
                  style={{
                    minHeight: 44,
                    padding: "10px 16px",
                    border: `1px solid ${T.accent.primary}`,
                    background: `${T.accent.primary}12`,
                    color: T.accent.primary,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  Retry App Store Pricing
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleRestore}
                style={{
                  minHeight: 44,
                  padding: "10px 16px",
                  border: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  color: T.text.secondary,
                  fontWeight: 750,
                  cursor: "pointer",
                }}
              >
                Restore Purchases
              </button>
            </div>
          </Card>
        ) : (
          <>
        {/* ═══ PRICING CARDS — StoreKit-driven layout ═══ */}
        <PlanOptionGrid
          plans={pricingPresentation.plans}
          selectedPlan={plan}
          onSelect={(nextPlan) => {
            setPlan(nextPlan);
            haptic.light();
          }}
        />

        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 9,
            padding: "12px 14px",
            background: `${plan === "lifetime" ? T.status.amber : plan === "yearly" ? T.accent.emerald : T.accent.primary}0f`,
            border: `1px solid ${plan === "lifetime" ? T.status.amber : plan === "yearly" ? T.accent.emerald : T.accent.primary}22`,
            borderRadius: T.radius.md,
            marginBottom: 14,
            animation: "fadeInUp .3s ease-out",
          }}
        >
          {plan === "lifetime" ? (
            <Shield size={15} color={T.status.amber} style={{ marginTop: 2, flexShrink: 0 }} />
          ) : (
            <Sparkles
              size={15}
              color={plan === "yearly" ? T.accent.emerald : T.accent.primary}
              style={{ marginTop: 2, flexShrink: 0 }}
            />
          )}
          <span style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.48 }}>
            {selectedPlanCopy.note}
          </span>
        </div>

        <Card
          style={{
            marginBottom: 16,
            padding: "16px 0 14px",
            background: "transparent",
            border: "none",
            borderTop: `1px solid ${T.border.subtle}`,
            borderBottom: `1px solid ${T.border.subtle}`,
            borderRadius: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 11, color: T.text.dim, fontWeight: 700, fontFamily: T.font.mono, letterSpacing: "0.05em" }}>
                SELECTED PLAN
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary, marginTop: 2 }}>
                {selectedPlanCopy.selectedPrice}
              </div>
            </div>
            <div style={{ fontSize: 11, color: T.text.secondary, textAlign: "right", lineHeight: 1.45, maxWidth: 180 }}>
              {selectedPlanCopy.selectedMeta}
            </div>
          </div>

          <div
            style={{
              padding: "0 2px 12px",
              fontSize: 12,
              lineHeight: 1.45,
              color: T.text.secondary,
            }}
          >
            {selectedPlanCopy.purchaseSummary}
          </div>

          <div style={{ margin: "0 0 12px" }}>
            <TrustSummarySheet surface="paywall" compact />
          </div>

          <button type="button"
            onClick={handlePurchase}
            disabled={purchasing}
            className="hover-btn"
            style={{
              width: "100%",
              padding: "15px 20px",
              borderRadius: 0,
              border: "none",
              borderTop: `1px solid ${plan === "yearly" ? T.accent.emerald : plan === "lifetime" ? T.status.amber : T.accent.primary}`,
              borderBottom: `1px solid ${plan === "yearly" ? T.accent.emerald : plan === "lifetime" ? T.status.amber : T.accent.primary}`,
              background: plan === "yearly"
                ? `${T.accent.emerald}12`
                : plan === "lifetime"
                  ? `${T.status.amber}12`
                  : `${T.accent.primary}12`,
              color: plan === "yearly" ? T.accent.emerald : plan === "lifetime" ? T.status.amber : T.accent.primary,
              fontSize: 15,
              fontWeight: 850,
              letterSpacing: "-0.01em",
              cursor: purchasing ? "wait" : "pointer",
              opacity: purchasing ? 0.6 : 1,
              marginBottom: 10,
              transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
              fontFamily: T.font.sans,
              boxShadow: plan === "yearly"
                ? `0 0 24px ${T.accent.emerald}18`
                : plan === "lifetime"
                  ? `0 0 24px ${T.status.amber}14`
                  : `0 0 24px ${T.accent.primary}16`,
            }}
          >
            {purchasing
              ? `Starting ${selectedPlanCopy.shortName.toLowerCase()} plan...`
              : selectedPlanCopy.cta}
          </button>

          <div style={{ textAlign: "center", paddingBottom: 4 }}>
            <button type="button"
              onClick={handleRestore}
              style={{
                background: "none",
                border: "none",
                color: T.accent.primary,
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                padding: "10px 16px",
                borderRadius: T.radius.md,
                transition: "opacity 0.2s",
                minHeight: 44,
              }}
            >
              Restore Purchases
            </button>
          </div>
          <p
            style={{
              fontSize: 10,
              color: T.text.muted,
              margin: "8px 8px 0",
              lineHeight: 1.5,
              letterSpacing: "0.01em",
              textAlign: "center",
            }}
          >
            {selectedPlanCopy.legal}
          </p>
        </Card>
          </>
        )}

        <Card style={{ marginBottom: 12, padding: "16px 0 14px", overflow: "hidden", background: "transparent", border: "none", borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}`, borderRadius: 0 }}>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11, color: T.accent.primary, fontWeight: 850, fontFamily: T.font.mono, letterSpacing: "0.06em" }}>
              WHAT PRO ADDS
            </div>
            <div style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.45, marginTop: 4 }}>
              Built for users who want Catalyst to stay useful after the first setup, not just impressive on day one.
            </div>
          </div>
          <div style={{ display: "grid", gap: 9 }}>
            {orderedProUnlocks.map((feature, i) => {
              const Icon = feature.icon;
              return (
                <div
                  key={feature.id}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "28px 1fr",
                    gap: 10,
                    alignItems: "flex-start",
                    padding: "10px 0",
                    borderTop: i === 0 ? "none" : `1px solid ${T.border.subtle}`,
                    animation: `fadeInUp .3s ease-out ${i * 0.035}s both`,
                  }}
                >
                  <div
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 0,
                      background: "transparent",
                      border: "none",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon size={15} color={T.accent.primary} />
                  </div>
                  <div>
                    <div style={{ fontSize: 12.5, color: T.text.primary, fontWeight: 800, marginBottom: 3 }}>
                      {feature.title}
                    </div>
                    <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45 }}>
                      {feature.detail}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <div style={{ marginTop: 4, display: "flex", justifyContent: "center", gap: 16, paddingBottom: 6 }}>
          <a
            href="https://catalystcash.app/terms"
            target="_blank"
            rel="noreferrer"
            style={{ color: T.text.muted, fontSize: 10, textDecoration: "underline", cursor: "pointer" }}
          >
            Terms of Service
          </a>
          <a
            href="https://catalystcash.app/privacy"
            target="_blank"
            rel="noreferrer"
            style={{ color: T.text.muted, fontSize: 10, textDecoration: "underline", cursor: "pointer" }}
          >
            Privacy Policy
          </a>
        </div>
      </div>
    </div>,
    document.body
  );
}
