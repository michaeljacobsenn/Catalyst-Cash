import type { ComponentType } from "react";

import { T } from "../constants.js";
import { ChevronRight } from "../icons";
import { haptic } from "../haptics.js";

export interface DashboardSetupStep {
  id: string;
  title: string;
  desc: string;
  done: boolean;
  action: () => void;
  Icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}

interface SetupChecklistCardProps {
  steps: DashboardSetupStep[];
  completedSteps: number;
  progressPct: number;
  isSmallPhone: boolean;
}

export default function SetupChecklistCard({
  steps,
  completedSteps,
  progressPct,
  isSmallPhone,
}: SetupChecklistCardProps) {
  if (completedSteps >= steps.length) return null;

  return (
    <div
      className="fade-in slide-up"
      style={{
        padding: isSmallPhone ? "16px 2px 18px" : "18px 2px 20px",
        background: "transparent",
        borderTop: `1px solid ${T.accent.emerald}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, paddingBottom: 14 }}>
        <div>
          <h3 style={{ fontSize: "clamp(17px, 4.8vw, 18px)", fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em", margin: "0 0 4px" }}>
            Setup Progress
          </h3>
          <p style={{ fontSize: 13, color: T.text.secondary, margin: 0 }}>
            Complete the essentials first, then refine later.
          </p>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: T.status.green, fontFamily: T.font.mono, letterSpacing: "0.02em", marginBottom: 6 }}>
            {completedSteps}/{steps.length}
          </div>
          <div style={{ width: 64, height: 4, background: `${T.status.green}20`, borderRadius: 2, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${progressPct}%`, background: T.status.green, transition: "width 0.8s cubic-bezier(.16,1,.3,1)" }} />
          </div>
        </div>
      </div>

      <div style={{ display: "grid" }}>
        {steps.map((step) => (
          <button
            type="button"
            key={step.id}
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
              if (!step.done) {
                event.currentTarget.style.opacity = "0.86";
              }
            }}
            onMouseLeave={(event) => {
              if (!step.done) {
                event.currentTarget.style.opacity = "1";
              }
            }}
            aria-label={`${step.title}. ${step.done ? "Completed" : "Open setup"}. ${step.desc}`}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 750, color: step.done ? T.accent.emerald : T.text.primary }}>
                {step.title}
              </div>
              <div style={{ fontSize: 12, color: T.text.dim, marginTop: 2 }}>{step.desc}</div>
            </div>
            {step.done ? (
              <div style={{ fontSize: 11, color: T.accent.emerald, fontWeight: 800 }}>Done</div>
            ) : (
              <ChevronRight size={18} color={T.accent.primary} />
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
