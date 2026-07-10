import type { ReactNode } from "react";

import { T } from "../constants.js";
import { Check, Clock, Loader2, Package, X } from "../icons.js";
import { Badge } from "../ui.js";

interface StreamingViewProps {
  streamText?: string;
  elapsed: number;
  isTest?: boolean;
  modelName?: string;
  onCancel?: () => void;
  title?: string;
  statusLabel?: string;
  helperText?: string;
  phase?: "bundling" | "connecting" | "analysis" | "moves" | "finalize" | "complete";
}

const PHASE_PROGRESS = {
  bundling: 12,
  connecting: 28,
  analysis: 56,
  moves: 82,
  finalize: 94,
  complete: 100,
} as const;

const STAGE_INDEX = {
  bundling: 0,
  connecting: 0,
  analysis: 1,
  moves: 2,
  finalize: 3,
  complete: 3,
} as const;

const STAGES = [
  { label: "Context", detail: "Bundling live balances and rules" },
  { label: "Analysis", detail: "Running the cash-flow and risk pass" },
  { label: "Moves", detail: "Building the briefing and actions" },
  { label: "Finalize", detail: "Packaging the finished briefing" },
];

export default function StreamingView({
  streamText,
  elapsed,
  isTest,
  modelName,
  onCancel,
  title,
  statusLabel,
  helperText,
  phase,
}: StreamingViewProps) {
  const inferredReceiving = Boolean(streamText && streamText.length > 5);
  const currentPhase =
    phase || (inferredReceiving ? "finalize" : elapsed > 40 ? "moves" : elapsed > 15 ? "analysis" : elapsed > 5 ? "connecting" : "bundling");
  const isReceiving = currentPhase === "finalize" || currentPhase === "complete";
  const progress = phase ? PHASE_PROGRESS[currentPhase] : isReceiving ? 100 : Math.min(inferProgress(elapsed), 95);
  const currentMsg = statusLabel || getPhaseMessage(currentPhase);
  const eta = getEta(currentPhase);
  const showCancel = Boolean(onCancel) && elapsed >= 5 && currentPhase !== "finalize" && currentPhase !== "complete";
  const showCancelProminent = Boolean(onCancel) && elapsed >= 20 && currentPhase !== "finalize" && currentPhase !== "complete";
  const stageIndex = STAGE_INDEX[currentPhase];
  const activeTone = currentPhase === "finalize" || currentPhase === "complete" ? T.accent.emerald : T.status.blue;

  return (
    <div
      style={{
        padding: "calc(var(--top-bar-h, 0px) + env(safe-area-inset-top, 0px) + 22px) 16px 32px",
        animation: "fadeIn .4s ease-out forwards",
        maxWidth: 430,
        margin: "0 auto",
      }}
    >
      <div style={{ textAlign: "center", marginBottom: 24, transition: "margin .4s ease" }}>
        <div
          style={{
            width: 54,
            height: 54,
            margin: "0 auto 18px",
            borderRadius: 18,
            overflow: "hidden",
            border: `1px solid ${T.border.subtle}`,
            boxShadow: `0 10px 26px ${T.accent.emerald}16`,
            transition: "transform .4s cubic-bezier(.16,1,.3,1), opacity .4s cubic-bezier(.16,1,.3,1), background-color .4s cubic-bezier(.16,1,.3,1), border-color .4s cubic-bezier(.16,1,.3,1), color .4s cubic-bezier(.16,1,.3,1), box-shadow .4s cubic-bezier(.16,1,.3,1)",
            background: T.bg.card,
          }}
        >
          <img
            src="/icon-192.png"
            alt="Catalyst Cash icon"
            width={54}
            height={54}
            decoding="async"
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              animation: isReceiving ? "none" : "pulse 2.5s cubic-bezier(0.4, 0, 0.6, 1) infinite",
            }}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 8 }}>
          <h2
            style={{
              fontSize: 22,
              fontWeight: 800,
              letterSpacing: "-0.02em",
              margin: 0,
              color: T.text.primary,
            }}
          >
            {title || "Running Audit"}
          </h2>
          {isTest && <Badge variant="amber" style={{ height: "fit-content" }}>TEST</Badge>}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            marginBottom: 22,
            opacity: 0.8,
          }}
        >
          <Mono>{elapsed}s elapsed</Mono>
          <span style={{ width: 4, height: 4, borderRadius: "50%", background: T.border.subtle, flexShrink: 0 }} />
          <Mono>{modelName || "AI Engine"}</Mono>
        </div>

        <div style={{ maxWidth: 398, margin: "0 auto", textAlign: "left" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: T.text.secondary }}>
              {currentMsg}
            </span>
            <span style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, fontFamily: T.font.mono }}>
              {Math.floor(progress)}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuenow={Math.floor(progress)}
            aria-valuemin={0}
            aria-valuemax={100}
            style={{
              height: 5,
              background: "rgba(166, 184, 216, 0.12)",
              borderRadius: 999,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${progress}%`,
                background: activeTone,
                borderRadius: 999,
                transition: "width 0.8s cubic-bezier(.16,1,.3,1)",
              }}
            />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}>
            <span style={{ fontSize: 11, color: T.text.dim, fontWeight: 500 }}>
              Est. {eta}
            </span>
            {(currentPhase === "finalize" || currentPhase === "complete") && (
              <span style={{ fontSize: 11, color: T.status.green, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ width: 4, height: 4, borderRadius: "50%", background: T.status.green, animation: "pulse 1.5s infinite" }} />
                Finalizing
              </span>
            )}
          </div>
        </div>

        {helperText && (
          <div
            style={{
              marginTop: 14,
              fontSize: 12,
              lineHeight: 1.5,
              color: T.text.secondary,
              maxWidth: 320,
              marginInline: "auto",
            }}
          >
            {helperText}
          </div>
        )}

        {showCancel && onCancel && (
          <div style={{ marginTop: 18 }}>
            <button type="button"
              onClick={onCancel}
              aria-label="Cancel audit"
              style={{
                height: 38,
                minHeight: 38,
                padding: "0 14px",
                borderRadius: 13,
                border: `1px solid ${showCancelProminent ? `${T.status.amber}55` : T.border.default}`,
                background: showCancelProminent ? `${T.status.amber}12` : "rgba(255,255,255,0.02)",
                color: showCancelProminent ? T.status.amber : T.text.secondary,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                fontSize: 12,
                fontWeight: 800,
                cursor: "pointer",
                transition: "border-color 0.4s ease, background 0.4s ease, color 0.4s ease",
              }}
            >
              <X size={14} />
              {showCancelProminent ? "Cancel audit" : "Cancel"}
            </button>
          </div>
        )}
      </div>

      <div
        style={{ display: "grid", gap: 16, alignItems: "stretch" }}
        role="status"
        aria-live="polite"
        aria-label={`Audit status: ${currentMsg}`}
      >
        <div
          style={{
            borderRadius: 18,
            padding: "16px 0 0",
            borderTop: `1px solid ${T.border.subtle}`,
            textAlign: "left",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              color: activeTone,
              fontSize: 12,
              fontWeight: 850,
              letterSpacing: "0.02em",
              textTransform: "none",
              marginBottom: 8,
            }}
          >
            {isReceiving ? <Package size={14} /> : <Loader2 size={14} className="spin" />}
            Catalyst is preparing your audit
          </div>

          <div
            style={{
              fontSize: 19,
              lineHeight: 1.35,
              fontWeight: 800,
              color: T.text.primary,
              letterSpacing: "-0.02em",
              marginBottom: 5,
            }}
          >
            {currentMsg}
          </div>

          <div
            style={{
              fontSize: 12.5,
              lineHeight: 1.6,
              color: T.text.secondary,
              maxWidth: 360,
              margin: 0,
            }}
          >
            {helperText || "We’ll show the finished briefing once the structured audit is complete."}
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gap: 0,
            borderTop: `1px solid ${T.border.subtle}`,
            borderBottom: `1px solid ${T.border.subtle}`,
          }}
        >
          {STAGES.map((stage, index) => {
            const isActive = index === stageIndex && currentPhase !== "complete";
            const isDone = index < stageIndex || currentPhase === "complete" || (currentPhase === "finalize" && index === 3);
            const accent = isActive ? activeTone : isDone ? T.status.green : T.text.dim;

            return (
              <div
                key={stage.label}
                style={{
                  display: "grid",
                  gridTemplateColumns: "28px 1fr",
                  gap: 12,
                  padding: "13px 0",
                  borderBottom: index === STAGES.length - 1 ? "none" : `1px solid ${T.border.subtle}`,
                  transition: "opacity .25s ease, color .25s ease",
                }}
              >
                <div
                  style={{
                    display: "grid",
                    justifyItems: "center",
                    position: "relative",
                  }}
                >
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: isActive || isDone ? `${accent}18` : "rgba(255,255,255,0.02)",
                      border: `1px solid ${isActive || isDone ? `${accent}44` : T.border.subtle}`,
                      color: accent,
                      fontSize: 10,
                      fontWeight: 900,
                      flexShrink: 0,
                    }}
                  >
                    {isDone ? <Check size={12} strokeWidth={3} /> : isActive ? <Clock size={12} strokeWidth={2.3} /> : index + 1}
                  </div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 850, color: isActive ? T.text.primary : T.text.secondary }}>
                    {stage.label}
                  </span>
                  <div style={{ fontSize: 11.5, lineHeight: 1.45, color: isActive ? T.text.secondary : T.text.dim, marginTop: 2 }}>
                    {stage.detail}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return (
    <span style={{ fontSize: 12, color: T.text.dim, fontWeight: 600, fontFamily: T.font.mono }}>
      {children}
    </span>
  );
}

function inferProgress(elapsed: number) {
  if (elapsed <= 5) return (elapsed / 5) * 15;
  if (elapsed <= 15) return 15 + ((elapsed - 5) / 10) * 15;
  if (elapsed <= 40) return 30 + ((elapsed - 15) / 25) * 35;
  if (elapsed <= 75) return 65 + ((elapsed - 40) / 35) * 25;
  return 90 + Math.min((elapsed - 75) / 20, 1) * 5;
}

function getPhaseMessage(
  currentPhase: "bundling" | "connecting" | "analysis" | "moves" | "finalize" | "complete"
) {
  if (currentPhase === "complete") return "Audit complete.";
  if (currentPhase === "finalize") return "Packaging final briefing...";
  if (currentPhase === "moves") return "Generating tactical recommendations...";
  if (currentPhase === "analysis") return "Analyzing transactions & balances...";
  if (currentPhase === "connecting") return "Connecting to AI engine...";
  if (currentPhase === "bundling") return "Bundling financial profile...";
  return "Preparing audit...";
}

function getEta(currentPhase: "bundling" | "connecting" | "analysis" | "moves" | "finalize" | "complete") {
  if (currentPhase === "complete") return "Ready";
  if (currentPhase === "finalize") return "< 5s";
  if (currentPhase === "moves") return "~15-30s";
  if (currentPhase === "analysis") return "~45s";
  return "~1m 15s";
}
