import { useEffect, useMemo, useRef, useState } from "react";

import { T } from "../../constants.js";
import { refreshRevenueCatCustomerInfo } from "../../subscription/revenueCatCustomerInfo.js";
import {
  getOptimisticTrialOfferEligibility,
  getTrialEligibility,
  getTrialPeriodProof,
  isDefinitiveTrialIneligibility,
  startTrial,
  syncTrialLifecycle,
  trackTrialOfferSeen,
} from "../../subscription/trial.js";
import type { ValueProofResult } from "../../valueProof/model.js";

interface TrialOfferCardProps {
  source: string;
  valueProof: ValueProofResult;
  onStarted: () => void;
}

export function TrialOfferCard({ source, valueProof, onStarted }: TrialOfferCardProps) {
  const [eligible, setEligible] = useState(false);
  const [checking, setChecking] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const impressionTracked = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void getOptimisticTrialOfferEligibility()
      .then(async (optimistic) => {
        if (cancelled) return;
        setEligible(optimistic.eligible);
        setChecking(false);
        if (!optimistic.eligible) return;

        try {
          const result = await getTrialEligibility();
          if (!cancelled && isDefinitiveTrialIneligibility(result)) {
            setEligible(false);
          }
        } catch {
          // Transient endpoint failures keep the client-eligible offer visible.
        }
      })
      .catch(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!eligible || impressionTracked.current) return;
    impressionTracked.current = true;
    void trackTrialOfferSeen(source);
  }, [eligible, source]);

  if (checking || !eligible) return null;

  const handleStart = async () => {
    setStarting(true);
    setError(null);
    try {
      const result = await startTrial({ source, valueProof });
      if (!result.started) {
        setError("This trial is no longer available for this account. You can keep using the free plan.");
        return;
      }
      onStarted();
    } catch {
      setError("The trial could not be started. Try again in a moment.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <section
      aria-label="7-day Pro trial"
      style={{
        margin: "16px 0 18px",
        padding: 16,
        borderRadius: 18,
        border: `1px solid ${T.accent.primary}42`,
        background: `${T.accent.primary}0D`,
        textAlign: "left",
      }}
    >
      <div style={{ fontSize: 11, fontWeight: 900, color: T.accent.primary, letterSpacing: "0.08em", textTransform: "uppercase" }}>
        Try Pro without committing
      </div>
      <p style={{ margin: "7px 0 12px", color: T.text.secondary, fontSize: 13, lineHeight: 1.5 }}>
        Full Pro caps apply for 7 days. No card and no auto-renewal. At day 7, you keep the free plan; your data never leaves.
      </p>
      <button
        type="button"
        onClick={() => void handleStart()}
        disabled={starting}
        style={{
          width: "100%",
          minHeight: 48,
          border: "none",
          borderRadius: 12,
          background: `linear-gradient(180deg, ${T.accent.primaryDeepTop} 0%, ${T.accent.primaryDeep} 100%)`,
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 1px 2px rgba(5,8,18,0.3)",
          color: T.accent.onPrimary,
          fontWeight: 800,
          fontSize: 13.5,
          cursor: starting ? "wait" : "pointer",
          opacity: starting ? 0.7 : 1,
        }}
      >
        {starting ? "Starting secure trial…" : "Start 7-day free trial — no card, no auto-renew"}
      </button>
      {error ? <p role="alert" style={{ margin: "9px 0 0", color: T.status.red, fontSize: 12 }}>{error}</p> : null}
    </section>
  );
}

export interface TrialExpiryProof {
  display: ValueProofResult;
  missedRewardsCents: number;
  renewalSavingsCents: number;
  auditCount: number;
}

export function useTrialExpiryProof(valueProof: ValueProofResult, loading: boolean) {
  const [proof, setProof] = useState<TrialExpiryProof | null | undefined>(undefined);
  const checked = useRef(false);

  useEffect(() => {
    if (loading || checked.current) return;
    checked.current = true;
    let cancelled = false;
    void refreshRevenueCatCustomerInfo()
      .then(async (customerInfo) => {
        await syncTrialLifecycle(customerInfo, valueProof);
        const trialProof = await getTrialPeriodProof(valueProof);
        if (cancelled) return;
        if (!trialProof) {
          setProof(null);
          return;
        }
        const aggregateCents = trialProof.foundCents + trialProof.missedRewardsCents;
        setProof({
          ...trialProof,
          display: {
            ...valueProof,
            period: "all_time",
            totalFoundCents: aggregateCents,
            totalMissedCents: trialProof.missedRewardsCents,
            components: valueProof.components.map((component) => {
              if (component.component === "renewal_savings") return { ...component, foundCents: trialProof.renewalSavingsCents };
              if (component.component === "missed_rewards") return { ...component, missedCents: trialProof.missedRewardsCents };
              return { ...component, foundCents: 0, missedCents: 0 };
            }),
            foundLines: [],
            missedLines: [],
          },
        });
      })
      .catch(() => {
        if (!cancelled) setProof(null);
      });
    return () => {
      cancelled = true;
    };
  }, [loading, valueProof]);

  return proof;
}

function money(cents: number) {
  return (Math.max(0, cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function TrialExpiryProofSummary({ proof }: { proof: TrialExpiryProof }) {
  const rows = useMemo(() => [
    ["Missed rewards identified", money(proof.missedRewardsCents)],
    ["Renewal savings recorded", money(proof.renewalSavingsCents)],
    ["Audits completed", String(proof.auditCount)],
  ], [proof]);

  return (
    <section aria-label="Your 7-day trial results" style={{ margin: "0 0 18px", padding: "0 14px 12px" }}>
      <div style={{ fontSize: 11, fontWeight: 900, color: T.accent.primary, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 9 }}>
        Your 7-day trial results
      </div>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", color: T.text.secondary, fontSize: 13 }}>
          <span>{label}</span><strong style={{ color: T.text.primary }}>{value}</strong>
        </div>
      ))}
      <p style={{ margin: "9px 0 0", color: T.text.muted, fontSize: 11, lineHeight: 1.45 }}>
        Your trial ended without a charge. Your free plan and local data remain available.
      </p>
    </section>
  );
}
