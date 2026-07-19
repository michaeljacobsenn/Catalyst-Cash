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
  exposureId: string;
  onStarted: () => void;
}

export function TrialOfferCard({ source, valueProof, exposureId, onStarted }: TrialOfferCardProps) {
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
    void trackTrialOfferSeen(source, exposureId);
  }, [eligible, exposureId, source]);

  if (checking || !eligible) return null;

  const handleStart = async () => {
    setStarting(true);
    setError(null);
    try {
      const result = await startTrial({ source, valueProof, exposureId });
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
        margin: "16px 0 20px",
        padding: "17px 0 18px",
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "transparent",
        textAlign: "left",
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 850, color: T.text.primary }}>
        Try Pro Without Committing
      </div>
      <p style={{ margin: "6px 0 14px", color: T.text.secondary, fontSize: 13, lineHeight: 1.5 }}>
        Full Pro caps apply for 7 days. No card and no auto-renewal. On day 7, Pro ends automatically; your free plan and locally saved setup stay available.
      </p>
      <button
        type="button"
        onClick={() => void handleStart()}
        disabled={starting}
        style={{
          width: "100%",
          minHeight: 48,
          border: `1px solid ${T.accent.primarySoft}`,
          borderRadius: 12,
          background: T.accent.primaryDeep,
          boxShadow: T.shadow.sm,
          color: T.accent.onPrimary,
          fontWeight: 800,
          fontSize: 13.5,
          cursor: starting ? "wait" : "pointer",
          opacity: starting ? 0.7 : 1,
        }}
      >
        {starting ? "Starting Secure Trial…" : "Start 7-Day Free Trial"}
      </button>
      {error ? <p role="alert" style={{ margin: "9px 0 0", color: T.status.red, fontSize: 12 }}>{error}</p> : null}
    </section>
  );
}

export interface TrialExpiryProof {
  display: ValueProofResult;
  trackedRenewalSavingsCents: number;
  estimatedAccruedCents: number;
  missedRewardsCents: number;
  auditCount: number;
}

interface TrialPeriodProofInput {
  foundCents: number;
  missedRewardsCents: number;
  renewalSavingsCents: number;
  auditCount: number;
}

export function buildTrialExpiryProof(valueProof: ValueProofResult, trialProof: TrialPeriodProofInput): TrialExpiryProof {
  const totalFoundCents = Math.max(0, Math.round(Number(trialProof.foundCents) || 0));
  const trackedRenewalSavingsCents = Math.min(
    totalFoundCents,
    Math.max(0, Math.round(Number(trialProof.renewalSavingsCents) || 0)),
  );
  const estimatedAccruedCents = Math.max(0, totalFoundCents - trackedRenewalSavingsCents);
  const missedRewardsCents = Math.max(0, Math.round(Number(trialProof.missedRewardsCents) || 0));
  return {
    display: {
      ...valueProof,
      period: "all_time",
      totalFoundCents,
      totalMissedCents: missedRewardsCents,
      components: valueProof.components.map((component) => {
        if (component.component === "realized_rewards") {
          return { ...component, foundCents: estimatedAccruedCents, missedCents: 0, lines: [] };
        }
        if (component.component === "renewal_savings") {
          return { ...component, foundCents: trackedRenewalSavingsCents, missedCents: 0, lines: [] };
        }
        if (component.component === "missed_rewards") {
          return { ...component, foundCents: 0, missedCents: missedRewardsCents, lines: [] };
        }
        return { ...component, foundCents: 0, missedCents: 0, lines: [] };
      }),
      foundLines: [],
      missedLines: [],
    },
    trackedRenewalSavingsCents,
    estimatedAccruedCents,
    missedRewardsCents,
    auditCount: Math.max(0, Math.round(Number(trialProof.auditCount) || 0)),
  };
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
        setProof(buildTrialExpiryProof(valueProof, trialProof));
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
    ["Tracked renewal savings", money(proof.trackedRenewalSavingsCents)],
    ["Estimated accrued value", money(proof.estimatedAccruedCents)],
    ["Potential missed rewards", money(proof.missedRewardsCents)],
    ["Audits completed", String(proof.auditCount)],
  ], [proof]);

  return (
    <section aria-label="Your 7-Day Trial Results" style={{ margin: "0 0 18px", padding: "0 0 14px", borderBottom: `1px solid ${T.border.subtle}` }}>
      <div style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, marginBottom: 9 }}>
        Your 7-Day Trial Results
      </div>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", color: T.text.secondary, fontSize: 13 }}>
          <span>{label}</span><strong style={{ color: T.text.primary }}>{value}</strong>
        </div>
      ))}
      <p style={{ margin: "9px 0 0", color: T.text.secondary, fontSize: 12, lineHeight: 1.45 }}>
        Your trial ended without a charge. Your free plan and local data remain available.
      </p>
    </section>
  );
}
