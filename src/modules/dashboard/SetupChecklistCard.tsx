import { useEffect, useState, type ComponentType } from "react";

import { T } from "../constants.js";
import { ChevronRight, X } from "../icons";
import { haptic } from "../haptics.js";
import { titleCaseHeading } from "../textCase.js";
import AuditAccuracyDismissSheet from "./AuditAccuracyDismissSheet.js";
import {
  getAuditAccuracyVisibility,
  neverShowAuditAccuracyAgain,
  remindAboutAuditAccuracyLater,
} from "./auditAccuracyPreferences.js";

export interface DashboardSetupStep {
  id: string;
  title: string;
  desc: string;
  done: boolean;
  action: () => void;
  Icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  goalSpecific?: boolean;
}

interface SetupChecklistCardProps {
  steps: DashboardSetupStep[];
  isSmallPhone: boolean;
  onVisibilityChange?: (visible: boolean) => void;
}

export default function SetupChecklistCard({
  steps,
  isSmallPhone,
  onVisibilityChange,
}: SetupChecklistCardProps) {
  const [preferenceReady, setPreferenceReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [dismissSheetOpen, setDismissSheetOpen] = useState(false);
  const [savingPreference, setSavingPreference] = useState(false);
  const accuracyComplete = steps.filter((step) => !step.goalSpecific).every((step) => step.done);
  const remainingSteps = steps.filter((step) => !step.done);

  useEffect(() => {
    let cancelled = false;
    if (accuracyComplete) {
      setPreferenceReady(true);
      setVisible(false);
      onVisibilityChange?.(false);
      return () => {
        cancelled = true;
      };
    }
    void getAuditAccuracyVisibility()
      .then((preference) => {
        if (cancelled) return;
        const nextVisible = preference === "visible";
        setVisible(nextVisible);
        setPreferenceReady(true);
        onVisibilityChange?.(nextVisible);
      })
      .catch(() => {
        if (cancelled) return;
        setVisible(true);
        setPreferenceReady(true);
        onVisibilityChange?.(true);
      });
    return () => {
      cancelled = true;
    };
  }, [accuracyComplete, onVisibilityChange]);

  const saveDismissal = async (save: () => Promise<unknown>) => {
    setSavingPreference(true);
    try {
      await save();
      setDismissSheetOpen(false);
      setVisible(false);
      onVisibilityChange?.(false);
    } catch {
      window.toast?.error?.("Could not save that preference");
    } finally {
      setSavingPreference(false);
    }
  };

  if (accuracyComplete || !preferenceReady || !visible || remainingSteps.length === 0) return null;

  return (
    <>
      <div
        className="fade-in slide-up"
        data-audit-accuracy-card="true"
        style={{
          marginBottom: 14,
          padding: isSmallPhone ? "16px 2px 18px" : "18px 2px 20px",
          background: "transparent",
          borderTop: `1px solid ${T.accent.emerald}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 44px", alignItems: "start", gap: 10, paddingBottom: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h3 style={{ fontSize: "clamp(17px, 4.8vw, 18px)", fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em", margin: 0 }}>
                Improve Audit Accuracy
              </h3>
              <span style={{ fontSize: 9, fontWeight: 850, color: T.accent.emerald, fontFamily: T.font.mono, letterSpacing: "0.04em", textTransform: "uppercase" }}>
                Optional
              </span>
            </div>
            <p style={{ fontSize: 12, lineHeight: 1.45, color: T.text.secondary, margin: "5px 0 0" }}>
              Add only the details that would make your next audit more precise.
            </p>
          </div>
          <button
            type="button"
            data-audit-accuracy-dismiss-trigger="true"
            aria-label="Hide Audit Accuracy Suggestions"
            aria-haspopup="dialog"
            aria-expanded={dismissSheetOpen}
            onClick={() => {
              haptic.selection();
              setDismissSheetOpen(true);
            }}
            style={{ width: 44, height: 44, borderRadius: 0, border: "none", background: "transparent", color: T.text.muted, display: "grid", placeItems: "center", cursor: "pointer" }}
          >
            <X size={18} strokeWidth={2.3} />
          </button>
        </div>

        <div style={{ display: "grid" }}>
          {remainingSteps.map((step) => (
            <button
              type="button"
              key={step.id}
              data-goal-specific={step.goalSpecific ? "true" : "false"}
              onClick={() => {
                haptic.selection();
                step.action();
              }}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 12,
                minHeight: 58,
                padding: "12px 0",
                cursor: "pointer",
                background: "transparent",
                border: "none",
                borderTop: `1px solid ${T.border.subtle}`,
                transition: "opacity 0.24s ease, color 0.24s ease",
                textAlign: "left",
              }}
              onMouseEnter={(event) => {
                event.currentTarget.style.opacity = "0.86";
              }}
              onMouseLeave={(event) => {
                event.currentTarget.style.opacity = "1";
              }}
              aria-label={`${step.title}. ${step.goalSpecific ? "Goal-specific enrichment" : "Optional audit detail"}. ${step.desc}`}
            >
              <div aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 9, display: "grid", placeItems: "center", flexShrink: 0, background: T.accent.primaryDim, color: T.accent.primary }}>
                <step.Icon size={15} color={T.accent.primary} strokeWidth={2.2} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 14, fontWeight: 750, color: T.text.primary }}>{titleCaseHeading(step.title)}</span>
                  {step.goalSpecific ? (
                    <span style={{ fontSize: 8.5, fontWeight: 850, color: T.accent.primary, fontFamily: T.font.mono, letterSpacing: "0.035em", textTransform: "uppercase" }}>
                      Your Goal
                    </span>
                  ) : null}
                </div>
                <div style={{ fontSize: 12, color: T.text.dim, marginTop: 2, lineHeight: 1.4 }}>{step.desc}</div>
              </div>
              <ChevronRight size={18} color={T.accent.primary} />
            </button>
          ))}
        </div>
      </div>
      <AuditAccuracyDismissSheet
        open={dismissSheetOpen}
        busy={savingPreference}
        onClose={() => setDismissSheetOpen(false)}
        onRemindLater={() => {
          void saveDismissal(remindAboutAuditAccuracyLater);
        }}
        onNeverShowAgain={() => {
          void saveDismissal(neverShowAuditAccuracyAgain);
        }}
      />
    </>
  );
}
