// ═══════════════════════════════════════════════════════════════
// PRO PAYWALL — Unified upgrade sheet for Catalyst Cash
// Shows Pro value, pricing, and purchase entry points.
// Only visible when shouldShowGating() returns true.
// ═══════════════════════════════════════════════════════════════
import type { PointerEvent, TouchEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { T } from "../constants.js";
import { getPaywallConfig } from "../appConfig.js";
import { type ExperimentArm, getExperimentArm } from "../experiments.js";
import {
  Activity,
  Calendar,
  Check,
  Cpu,
  CreditCard,
  Database,
  Download,
  Landmark,
  MessageCircle,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
} from "../icons.js";
import { haptic } from "../haptics.js";
import { IAP_PRICING } from "../subscription.js";
import { log } from "../logger.js";
import PaywallProofHeader, { getProofComponentCents } from "./PaywallProofHeader.js";
import TrustSummarySheet from "../trust/TrustSummarySheet.js";
import { Card } from "../ui.js";
import { db } from "../utils.js";
import { useValueProof } from "../valueProof/useValueProof.js";

const loadRevenueCat = () => import("../revenuecat.js");
import { trackFunnel, trackPaywallView, trackPlaidTelemetry } from "../funnelAnalytics.js";

const LEDGER_PREVIEW_TELEMETRY_KEY = "plaid-ledger-preview-telemetry";

interface ProPaywallProps {
  onClose: () => void;
  source?: string;
}

interface LocalToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
  info?: (message: string) => void;
}

type PlanKey = "yearly" | "monthly" | "lifetime";
type PaywallLayoutVariant = "feature_led" | "proof_led";
type ProUnlockGroup = "audit" | "rewards" | "privacy" | "other";
const PLAN_DISPLAY_ORDER: PlanKey[] = ["monthly", "yearly", "lifetime"];
const REVIEW_ENABLED_PLAN_KEYS: PlanKey[] = PLAN_DISPLAY_ORDER;
const FALLBACK_PLAN_KEYS: PlanKey[] = PLAN_DISPLAY_ORDER;

function orderPlansForDisplay(plans: PlanKey[]): PlanKey[] {
  return PLAN_DISPLAY_ORDER.filter(planKey => plans.includes(planKey));
}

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

const PRO_VALUE_PILLARS = [
  {
    title: "Stay current when money changes",
    detail: "Run up to 20 AI audits per month around paydays, new bills, large purchases, or debt moves.",
    icon: Activity,
  },
  {
    title: "Keep asking without getting stuck",
    detail: "Use 30 Ask AI chats per day with advanced planning modes for follow-ups that need more depth.",
    icon: MessageCircle,
  },
  {
    title: "Connect the full picture",
    detail: "Link up to 8 institutions and unlock the full ledger, archive, exports, card rankings, and renewal tools.",
    icon: Landmark,
  },
];

const PRO_UNLOCKS = [
  {
    id: "audit_capacity",
    group: "audit",
    title: "20 AI audits/month",
    detail: "Rerun your briefing when real life changes instead of waiting for the next free reset.",
    icon: Activity,
  },
  {
    id: "ask_ai_capacity",
    group: "other",
    title: "30 Ask AI chats/day",
    detail: "Ask follow-up questions while you are still in the decision, not after momentum is gone.",
    icon: MessageCircle,
  },
  {
    id: "advanced_ai_modes",
    group: "audit",
    title: "Advanced AI modes",
    detail: "Use deeper reasoning for expensive, urgent, or ambiguous tradeoffs.",
    icon: Cpu,
  },
  {
    id: "audit_archive",
    group: "audit",
    title: "Full audit archive",
    detail: "Keep every briefing so progress, regressions, and timing decisions stay visible.",
    icon: Database,
  },
  {
    id: "plaid_institutions",
    group: "other",
    title: "8 Plaid institutions",
    detail: "Bring more banks, cards, loans, and cash accounts into one operating view.",
    icon: Landmark,
  },
  {
    id: "ledger_search_export",
    group: "other",
    title: "Full ledger search + export",
    detail: "Find, filter, and export transactions instead of stopping at a short preview.",
    icon: Search,
  },
  {
    id: "rewards_ranking",
    group: "rewards",
    title: "Full rewards ranking",
    detail: "Compare your card stack, signup bonuses, and value tradeoffs beyond one best pick.",
    icon: CreditCard,
  },
  {
    id: "renewals_assist",
    group: "other",
    title: "Renewals assist",
    detail: "Unlock subscription actions: retention flows, cancel shortcuts, and support scripts.",
    icon: RefreshCw,
  },
  {
    id: "cash_flow_heatmap",
    group: "other",
    title: "Cash-flow heatmap",
    detail: "See when liquidity tightens before a bill, transfer, or paycheck timing gap surprises you.",
    icon: Calendar,
  },
  {
    id: "audit_ledger_exports",
    group: "privacy",
    title: "Audit + ledger exports",
    detail: "Save the evidence behind decisions for review, planning, or your own records.",
    icon: Download,
  },
] as const satisfies readonly {
  id: string;
  group: ProUnlockGroup;
  title: string;
  detail: string;
  icon: typeof Activity;
}[];

const PLAN_COPY: Record<PlanKey, {
  shortName: string;
  subtitle: string;
  badge: string | null;
  note: string;
  purchaseSummary: string;
  selectedMeta: string;
  cta: string;
  legal: string;
}> = {
  monthly: {
    shortName: "Monthly",
    subtitle: "Flexible access",
    badge: null,
    note:
      "Best when you want full Pro for a single month or want to test whether deeper capacity earns a place in your routine.",
    purchaseSummary:
      "Full Pro for one month: more AI capacity, deeper reasoning, full archive, and broader account coverage without an annual commitment.",
    selectedMeta: "Lower upfront cost · cancel anytime",
    cta: `Start Monthly for ${IAP_PRICING.monthly.price}/mo`,
    legal:
      "Catalyst Cash Pro Monthly is $12.99 for 1 month. Payment is charged to your Apple ID. Subscription auto-renews unless cancelled at least 24 hours before the end of the current period.",
  },
  yearly: {
    shortName: "Annual",
    subtitle: "Best value",
    badge: IAP_PRICING.yearly.savings,
    note:
      "Best when an annual plan is available and you expect Catalyst to become part of your weekly routine.",
    purchaseSummary:
      "Keep Pro active for a full annual cycle so audits, Ask AI, and history stay continuous.",
    selectedMeta: "Annual access",
    cta: `Start Free Trial, then ${IAP_PRICING.yearly.price}/yr`,
    legal:
      "Catalyst Cash Pro Annual is $119.99 for 1 year. Payment is charged to your Apple ID. Subscription auto-renews unless cancelled at least 24 hours before the end of the current period.",
  },
  lifetime: {
    shortName: "Lifetime",
    subtitle: "Pay once",
    badge: "Best value · No renewal",
    note:
      "Best if Catalyst becomes your long-term finance system. One purchase unlocks every current Pro feature and costs less than roughly 20 months of monthly Pro.",
    purchaseSummary:
      "Pay once for every current Pro feature, then keep the same premium workflow without subscription renewal decisions.",
    selectedMeta: "Pay once · no subscription renewal",
    cta: `Unlock Lifetime Pro for ${IAP_PRICING.lifetime.price}`,
    legal:
      "Catalyst Cash Pro Lifetime is a one-time $249.99 purchase. Payment is charged to your Apple ID and does not auto-renew.",
  },
};

const PAYWALL_CONTEXT = {
  default: {
    eyebrow: "CATALYST CASH PRO",
    title: "Run the full weekly money routine",
    body:
      "Pro is the upgrade for heavier use: more audits, more Ask AI, more linked institutions, and the archive needed to make clearer money decisions over time.",
    highlight: "Best for people who rely on Catalyst every week, not just occasionally.",
  },
  askai: {
    eyebrow: "ASK AI PRO",
    title: "Get deeper AI when the question is expensive",
    body:
      "Pro raises your Ask AI capacity and unlocks advanced reasoning for harder tradeoffs across cash, debt, renewals, and timing.",
    highlight: "Best if Ask AI is becoming part of your real money workflow.",
  },
  audit: {
    eyebrow: "WEEKLY BRIEFING PRO",
    title: "Run more briefings with a deeper model stack",
    body:
      "Pro is built for people who rerun the briefing around paydays, large moves, and changing obligations instead of waiting a full week.",
    highlight: "Best if you want your weekly system of record to stay current.",
  },
  history: {
    eyebrow: "ARCHIVE PRO",
    title: "Keep the full financial archive",
    body:
      "Pro keeps the complete briefing history so you can validate whether changes are actually improving cash safety, debt pressure, and trend direction.",
    highlight: "Best if you want proof that your decisions are working over time.",
  },
  ledger: {
    eyebrow: "LEDGER PRO",
    title: "Turn transactions into a real operating tool",
    body:
      "Pro unlocks the full ledger: search, filter, export, and cleanup so the details behind the briefing are actually usable.",
    highlight: "Best if raw transaction detail changes your decisions.",
  },
  renewals: {
    eyebrow: "RENEWALS PRO",
    title: "Clean up recurring spending faster",
    body:
      "Pro unlocks the subscription-management layer: retention flows, verified cancel shortcuts, and AI-ready support scripts for recurring charges.",
    highlight: "Best if subscriptions and repeat charges are a meaningful leak you want to act on quickly.",
  },
  budget: {
    eyebrow: "BUDGET PRO",
    title: "Run a smarter paycheck budget",
    body:
      "Pro layers AI-seeded budgeting, overspend detection, and better archive depth on top of the paycheck workflow.",
    highlight: "Best if you want your budget and briefing to reinforce each other.",
  },
  settings: {
    eyebrow: "PRO PLAN",
    title: "Upgrade only if the extra depth will matter",
    body:
      "Pro is for people who want broader Plaid coverage, deeper AI, and a cleaner long-term record of how their money system is changing.",
    highlight: "Best if Catalyst is already earning a place in your weekly routine.",
  },
  cardwizard: {
    eyebrow: "CARD WIZARD PRO",
    title: "Unlock the full card strategy layer",
    body:
      "Pro gives you the premium decision support for choosing, comparing, and justifying the right cards across spending and retention scenarios.",
    highlight: "Best if card strategy is part of your actual optimization loop.",
  },
} as const;

function resolveRequestedVariant(value: unknown): PaywallLayoutVariant {
  return value === "proof_led" ? "proof_led" : "feature_led";
}

function orderUnlocksForDisplay(featureOrder: unknown) {
  const order = Array.isArray(featureOrder) ? featureOrder.map(item => String(item || "")) : [];
  const groupRank = new Map(order.map((group, index) => [group, index]));
  return [...PRO_UNLOCKS].sort((left, right) => {
    const leftRank = groupRank.has(left.group) ? groupRank.get(left.group) || 0 : Number.MAX_SAFE_INTEGER;
    const rightRank = groupRank.has(right.group) ? groupRank.get(right.group) || 0 : Number.MAX_SAFE_INTEGER;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return PRO_UNLOCKS.findIndex(item => item.id === left.id) - PRO_UNLOCKS.findIndex(item => item.id === right.id);
  });
}

function paywallProofQualifies(valueProof: ReturnType<typeof useValueProof>, proofThresholds: { minRewardsCents?: unknown; minSavingsCents?: unknown } = {}) {
  if (valueProof.loading || !valueProof.shouldDisplay || valueProof.display.excludedDemo) return false;
  const minDisplayCents = Math.max(0, Math.round(Number(valueProof.minDisplayCents) || 0));
  if (valueProof.display.totalFoundCents < minDisplayCents) return false;

  const rewardsCents = getProofComponentCents(valueProof.display, ["realized_rewards", "signup_bonus"]);
  const savingsCents = getProofComponentCents(valueProof.display, ["renewal_savings", "move_savings"]);
  const minRewardsCents = Math.max(0, Math.round(Number(proofThresholds.minRewardsCents) || 0));
  const minSavingsCents = Math.max(0, Math.round(Number(proofThresholds.minSavingsCents) || 0));

  return rewardsCents >= minRewardsCents || savingsCents >= minSavingsCents;
}

export default function ProPaywall({ onClose, source = "default" }: ProPaywallProps) {
  const [plan, setPlan] = useState<PlanKey>("yearly");
  const [availablePlans, setAvailablePlans] = useState<PlanKey[]>(FALLBACK_PLAN_KEYS);
  const [purchasing, setPurchasing] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [closing, setClosing] = useState(false);
  const dragStartY = useRef<number | null>(null);
  const dragStartTime = useRef(0);
  const dragOffset = useRef(0);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const paywallViewTrackedRef = useRef(false);
  const appWindow = window as Window & { toast?: LocalToastApi };
  const context = PAYWALL_CONTEXT[source as keyof typeof PAYWALL_CONTEXT] || PAYWALL_CONTEXT.default;
  const paywallConfig = getPaywallConfig();
  const [paywallExperimentArm, setPaywallExperimentArm] = useState<ExperimentArm | "loading">(
    paywallConfig.layoutVariant === "proof_led" ? "loading" : "off"
  );
  const valueProof = useValueProof();
  const experimentResolving = paywallConfig.layoutVariant === "proof_led" && paywallExperimentArm === "loading";
  // Variant resolution order: kill switch in getPaywallConfig -> explicit feature_led -> experiment bucket -> proof qualification.
  const requestedVariant = resolveRequestedVariant(
    paywallConfig.layoutVariant === "proof_led" && paywallExperimentArm !== "control" && !experimentResolving ? "proof_led" : "feature_led"
  );
  const proofQualifies = requestedVariant === "proof_led" && paywallProofQualifies(valueProof, paywallConfig.proofThresholds);
  const effectiveLayoutVariant: PaywallLayoutVariant = proofQualifies ? "proof_led" : "feature_led";
  const paywallViewReady = !experimentResolving && (requestedVariant !== "proof_led" || !valueProof.loading);
  const orderedProUnlocks = useMemo(() => orderUnlocksForDisplay(paywallConfig.featureOrder), [paywallConfig.featureOrder]);
  const selectedPlanCopy = PLAN_COPY[plan];
  const selectedPlanPrice =
    plan === "yearly" ? `${IAP_PRICING.yearly.price}/yr` : plan === "lifetime" ? IAP_PRICING.lifetime.price : `${IAP_PRICING.monthly.price}/mo`;
  const gridTemplateColumns = availablePlans.length === 1 ? "1fr" : `repeat(${availablePlans.length}, minmax(0, 1fr))`;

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
    void trackFunnel("paywall_viewed");
    const experimentArm = paywallExperimentArm === "loading" ? "off" : paywallExperimentArm;
    void trackPaywallView(
      effectiveLayoutVariant,
      requestedVariant === effectiveLayoutVariant
        ? { source, experimentArm }
        : { source, experimentArm, requestedVariant }
    );
  }, [effectiveLayoutVariant, paywallExperimentArm, paywallViewReady, requestedVariant, source]);

  useEffect(() => {
    let cancelled = false;
    loadRevenueCat()
      .then(async mod => {
        const plans = await mod.getAvailableProPlans?.();
        if (cancelled || !Array.isArray(plans)) return;
        const normalized = plans.filter(
          (p): p is PlanKey => (p === "monthly" || p === "yearly" || p === "lifetime") && REVIEW_ENABLED_PLAN_KEYS.includes(p),
        );
        const ordered = orderPlansForDisplay(normalized);
        setAvailablePlans(ordered.length ? ordered : FALLBACK_PLAN_KEYS);
      })
      .catch(() => {
        if (!cancelled) setAvailablePlans(FALLBACK_PLAN_KEYS);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!availablePlans.includes(plan)) {
      setPlan(availablePlans.includes("yearly") ? "yearly" : availablePlans[0] || "monthly");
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
    haptic.medium();
    setPurchasing(true);
    try {
      const { purchaseProPlan } = await loadRevenueCat();
      const result = await purchaseProPlan(plan);
      if (result === true) {
        appWindow.toast?.success?.("Welcome to Catalyst Cash Pro!");
        if (plan === "yearly") {
          void trackFunnel("trial_started");
        } else {
          void trackFunnel("converted");
        }
        if (source === "ledger") {
          void trackLedgerPreviewUpgrade(plan);
        }
        void trackFunnel("pro_unlocked");
        onClose();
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
            height: 40,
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
          <PaywallProofHeader
            display={valueProof.display}
            headlineTemplates={[paywallConfig.headline, valueProof.config?.copyTemplates?.paywall]}
            subheadline={paywallConfig.subheadline}
            annualPrice={IAP_PRICING.yearly.price}
          />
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

        {/* ═══ PRICING CARDS — Psychology-driven layout ═══ */}
        <style>{`
          @keyframes pricingShimmer {
            0% { transform: translateX(-100%) rotate(-12deg); }
            100% { transform: translateX(200%) rotate(-12deg); }
          }
          @keyframes trialPulse {
            0%, 100% { opacity: 1; transform: scale(1); }
            50% { opacity: 0.5; transform: scale(0.85); }
          }
        `}</style>
        <div style={{ display: "grid", gridTemplateColumns, gap: 10, marginBottom: 14, alignItems: "stretch" }}>
          {availablePlans.map(p => {
            const pricing = IAP_PRICING[p];
            const active = plan === p;
            const isYearly = p === "yearly";
            const isLifetime = p === "lifetime";
            const isMonthly = p === "monthly";
            const accent = isYearly ? T.accent.emerald : isLifetime ? T.status.amber : T.accent.primary;

            return (
              <button type="button"
                key={p}
                onClick={() => {
                  setPlan(p);
                  haptic.light();
                }}
                style={{
                  padding: "0 8px 12px",
                  borderRadius: 16,
                  cursor: "pointer",
                  border: active
                    ? `1.5px solid ${accent}`
                    : `1px solid ${isYearly ? `${accent}40` : T.border.default}`,
                  background: active
                    ? `linear-gradient(180deg, ${accent}12, ${T.bg.card} 54%, transparent)`
                    : isYearly
                      ? `linear-gradient(180deg, ${accent}08, ${T.bg.card} 52%, transparent)`
                      : T.bg.card,
                  textAlign: "center",
                  position: "relative",
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "flex-start",
                  gap: 5,
                  minHeight: 176,
                  height: "100%",
                  boxSizing: "border-box",
                  boxShadow: active
                    ? `0 0 0 1px ${accent}18, inset 0 1px 0 rgba(255,255,255,0.04)`
                    : "inset 0 1px 0 rgba(255,255,255,0.03)",
                  transition: "transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.25s ease, background 0.25s ease, box-shadow 0.25s ease",
                  transform: active ? "translateY(-2px)" : "none",
                  transformOrigin: "center bottom",
                  willChange: "transform",
                  zIndex: active ? 2 : 1,
                }}
              >
                {/* Shimmer sweep on annual card */}
                {isYearly && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      overflow: "hidden",
                      borderRadius: 16,
                      pointerEvents: "none",
                      zIndex: 0,
                    }}
                  >
                    <div
                      style={{
                        position: "absolute",
                        top: -20,
                        left: -40,
                        width: 50,
                        height: 260,
                        background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent)",
                        animation: "pricingShimmer 4s ease-in-out 1.5s infinite",
                        pointerEvents: "none",
                      }}
                    />
                  </div>
                )}

                {/* Top ribbon / badge area */}
                {isYearly ? (
                  <div
                    style={{
                      width: "calc(100% + 16px)",
                      minHeight: 34,
                      margin: "0 -8px 4px",
                      padding: "6px 8px 7px",
                      background: `linear-gradient(135deg, ${accent}, ${accent}D0)`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      borderRadius: "14px 14px 0 0",
                      position: "relative",
                      zIndex: 1,
                      boxSizing: "border-box",
                    }}
                  >
                    <Sparkles size={10} color="rgba(0,0,0,0.7)" strokeWidth={2.5} />
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 900,
                        color: "rgba(0,0,0,0.75)",
                        letterSpacing: "0.1em",
                        textTransform: "uppercase",
                        fontFamily: T.font.mono,
                      }}
                    >
                      BEST VALUE
                    </span>
                  </div>
                ) : (
                  <div style={{ height: 34, minHeight: 34 }} />
                )}

                {/* Active indicator */}
                {active && (
                  <div
                    style={{
                      position: "absolute",
                      top: isYearly ? 40 : 12,
                      right: 10,
                      width: 20,
                      height: 20,
                      borderRadius: "50%",
                      background: `linear-gradient(135deg, ${accent}, ${accent}D0)`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      boxShadow: `0 2px 8px ${accent}40`,
                      zIndex: 2,
                    }}
                  >
                    <Check size={11} color={isYearly || isLifetime ? "rgba(0,0,0,0.7)" : "#fff"} strokeWidth={3} />
                  </div>
                )}

                {/* Plan name */}
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 850,
                    color: active ? T.text.primary : T.text.secondary,
                    letterSpacing: "-0.01em",
                    position: "relative",
                    zIndex: 1,
                  }}
                >
                  {isYearly ? "Annual" : isLifetime ? "Lifetime" : "Monthly"}
                </div>

                {/* Main price */}
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 900,
                    color: active ? accent : T.text.primary,
                    fontFamily: T.font.mono,
                    lineHeight: 1,
                    letterSpacing: "-0.04em",
                    position: "relative",
                    zIndex: 1,
                  }}
                >
                  {pricing.price}
                </div>

                {/* Period */}
                <div
                  style={{
                    fontSize: 10,
                    color: T.text.dim,
                    fontWeight: 700,
                    lineHeight: 1.2,
                    position: "relative",
                    zIndex: 1,
                  }}
                >
                  {isMonthly ? "per month" : isYearly ? "per year" : "one-time purchase"}
                </div>

                {/* Annual: per-day pill + trial */}
                {isYearly && (
                  <div
                    style={{
                      fontSize: 10.5,
                      fontWeight: 800,
                      color: accent,
                      fontFamily: T.font.mono,
                      lineHeight: 1,
                      padding: "4px 10px",
                      borderRadius: 99,
                      background: `${accent}12`,
                      border: `1px solid ${accent}20`,
                      position: "relative",
                      zIndex: 1,
                    }}
                  >
                    Just $0.33/day
                  </div>
                )}
                {pricing.trial && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      marginTop: 2,
                      padding: "4px 10px",
                      borderRadius: 99,
                      background: `${T.status.green}14`,
                      border: `1px solid ${T.status.green}25`,
                      position: "relative",
                      zIndex: 1,
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: T.status.green,
                        animation: "trialPulse 2s ease-in-out infinite",
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 800,
                        color: T.status.green,
                      }}
                    >
                      {pricing.trial}
                    </span>
                  </div>
                )}

                {/* Lifetime: reframe to months */}
                {isLifetime && (
                  <>
                    <div
                      style={{
                        fontSize: 9,
                        color: accent,
                        fontWeight: 700,
                        fontFamily: T.font.mono,
                        lineHeight: 1.15,
                        opacity: 0.8,
                        marginTop: 2,
                        position: "relative",
                        zIndex: 1,
                      }}
                    >
                      ≈ 19 months of monthly
                    </div>
                    <div
                      style={{
                        width: "100%",
                        padding: "5px 8px",
                        borderRadius: 99,
                        background: `linear-gradient(135deg, ${accent}20, ${accent}10)`,
                        border: `1px solid ${accent}30`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 7.5,
                        fontWeight: 900,
                        color: accent,
                        letterSpacing: "0.1em",
                        textTransform: "uppercase",
                        fontFamily: T.font.mono,
                        marginTop: 3,
                        boxSizing: "border-box",
                        position: "relative",
                        zIndex: 1,
                      }}
                    >
                      PAY ONCE FOREVER
                    </div>
                  </>
                )}

                {/* Monthly: cancel anytime + no commitment */}
                {isMonthly && (
                  <>
                    <div
                      style={{
                        fontSize: 10,
                        fontWeight: 800,
                        color: T.accent.primary,
                        fontFamily: T.font.mono,
                        lineHeight: 1,
                        padding: "4px 10px",
                        borderRadius: 99,
                        background: `${T.accent.primary}12`,
                        border: `1px solid ${T.accent.primary}20`,
                        position: "relative",
                        zIndex: 1,
                      }}
                    >
                      Cancel anytime
                    </div>
                    <div
                      style={{
                        fontSize: 9,
                        color: T.text.muted,
                        fontWeight: 650,
                        lineHeight: 1.25,
                        position: "relative",
                        zIndex: 1,
                      }}
                    >
                      No commitment
                    </div>
                  </>
                )}
              </button>
            );
          })}
        </div>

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
                {selectedPlanPrice}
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
