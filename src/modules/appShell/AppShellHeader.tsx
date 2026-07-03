import { Suspense, lazy, useEffect, useState } from "react";
import type { FocusEvent as ReactFocusEvent, RefObject } from "react";
import { createPortal } from "react-dom";
import { BookOpen, ChevronDown, ClipboardList, Eye, EyeOff, Settings2, Trash2 } from "../icons";
import { T } from "../constants.js";
import type { AppTab } from "../contexts/NavigationContext.js";
import { getTracking } from "../ui.js";

interface AppShellHeaderProps {
  tab: AppTab;
  topBarRef: RefObject<HTMLDivElement | null>;
  headerHidden: boolean;
  showGuide: boolean;
  setShowGuide: (value: boolean | ((prev: boolean) => boolean)) => void;
  privacyMode: boolean;
  setPrivacyMode: (value: boolean | ((prev: boolean) => boolean)) => void;
  navTo: (tab: AppTab) => void;
  demoActive?: boolean;
  onResetDemo?: () => void | Promise<void>;
  demoStageId?: string | null;
  demoStages?: DemoStageOption[];
  demoFeatureOutline?: DemoFeatureSection[];
  onSelectDemoStage?: (stageId: string) => void | Promise<void>;
}

interface DemoStageHighlight {
  surface: string;
  label: string;
  detail: string;
}

interface DemoStageOption {
  id: string;
  name: string;
  stageLabel: string;
  shortLabel?: string;
  focus?: string;
  outcome?: string;
  highlights?: DemoStageHighlight[];
}

interface DemoFeatureSection {
  surface: string;
  panels: string[];
}

const HEADER_SIDE_WIDTH = 86;
const DEMO_CHIP_HEIGHT = 22;
const DEMO_CHIP_VERTICAL_PADDING = 0;
const DEMO_CHIP_HORIZONTAL_PADDING = 5;
const DEMO_PHASE_CONTROL_WIDTH = 58;
const DemoTourPanel = lazy(() => import("./DemoTourPanel.js"));

export function SkipToContentLink() {
  return (
    <a
      href="#main-content"
      style={{
        position: "absolute",
        top: -60,
        left: 16,
        zIndex: 100,
        background: T.accent.primary,
        color: "#fff",
        padding: "8px 16px",
        borderRadius: T.radius.md,
        fontWeight: 700,
        fontSize: 13,
        transition: "top .2s ease",
      }}
      onFocus={(e: ReactFocusEvent<HTMLAnchorElement>) => (e.currentTarget.style.top = "8px")}
      onBlur={(e: ReactFocusEvent<HTMLAnchorElement>) => (e.currentTarget.style.top = "-60px")}
    >
      Skip to content
    </a>
  );
}

function dispatchClearAiChat() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("catalyst:clear-ai-chat"));
}

interface AiChatStateEvent extends Event {
  detail?: {
    hasMessages?: boolean;
  };
}

function getHeaderTitle(tab: AppTab) {
  if (tab === "dashboard") return "Money Snapshot";
  if (tab === "audit") return "Weekly Briefing";
  if (tab === "chat") return "Ask AI";
  if (tab === "cashflow") return "Cash Flow";
  if (tab === "portfolio") return "Portfolio";
  return "";
}

function getHeaderEyebrow(tab: AppTab) {
  if (tab === "dashboard") return "WEEKLY OVERVIEW";
  if (tab === "audit") return "AUDIT RESULTS";
  if (tab === "chat") return "PRIVATE FINANCE ASSISTANT";
  if (tab === "cashflow") return "BILLS, BUDGET, RENEWALS";
  if (tab === "portfolio") return "ACCOUNTS, CARDS, REWARDS";
  return "";
}

export default function AppShellHeader({
  tab,
  topBarRef,
  headerHidden,
  showGuide,
  setShowGuide,
  privacyMode,
  setPrivacyMode,
  navTo,
  demoActive = false,
  onResetDemo,
  demoStageId,
  demoStages = [],
  demoFeatureOutline = [],
  onSelectDemoStage,
}: AppShellHeaderProps) {
  const [hasAiChatMessages, setHasAiChatMessages] = useState(false);
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const [demoOutlineOpen, setDemoOutlineOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleChatState = (event: Event) => {
      const chatStateEvent = event as AiChatStateEvent;
      setHasAiChatMessages(Boolean(chatStateEvent.detail?.hasMessages));
    };
    window.addEventListener("catalyst:ai-chat-state", handleChatState);
    return () => window.removeEventListener("catalyst:ai-chat-state", handleChatState);
  }, []);

  const requestClearAiChat = () => {
    if (!hasAiChatMessages) return;
    setConfirmClearChat(true);
  };

  const confirmClearAiChat = () => {
    setConfirmClearChat(false);
    dispatchClearAiChat();
  };

  const clearChatDisabled = tab === "chat" && !hasAiChatMessages;
  const currentDemoStageIndex = demoStages.findIndex((stage) => stage.id === demoStageId);
  const currentDemoStage = currentDemoStageIndex >= 0 ? demoStages[currentDemoStageIndex] ?? null : null;
  const hasDemoStagePicker = demoActive && demoStages.length > 0 && typeof onSelectDemoStage === "function";

  useEffect(() => {
    if (!demoActive) setDemoOutlineOpen(false);
  }, [demoActive]);

  return (
    <div
      ref={topBarRef}
      style={{
        position: "relative",
        top: 0,
        flexShrink: 0,
        zIndex: 10,
        transform: headerHidden ? "translateY(-100%)" : "translateY(0)",
        transition: "transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
        willChange: "transform",
      }}
    >
      <style>{`
        .app-shell-header-icon {
          width: 44px;
          height: 44px;
          appearance: none;
          -webkit-appearance: none;
          border: 0;
          border-radius: 999px;
          background: transparent;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0;
          color: ${T.accent.primary};
          cursor: pointer;
          position: relative;
          transition: color .18s cubic-bezier(.16,1,.3,1), opacity .18s cubic-bezier(.16,1,.3,1), transform .18s cubic-bezier(.16,1,.3,1), background-color .18s cubic-bezier(.16,1,.3,1);
          -webkit-tap-highlight-color: transparent;
        }
        .app-shell-header-icon::before {
          content: "";
          position: absolute;
          inset: 6px;
          border-radius: inherit;
          background: transparent;
          transform: scale(.82);
          opacity: 0;
          transition: opacity .18s cubic-bezier(.16,1,.3,1), transform .18s cubic-bezier(.16,1,.3,1), background-color .18s cubic-bezier(.16,1,.3,1);
        }
        .app-shell-header-icon:hover {
          color: ${T.accent.primary};
        }
        .app-shell-header-icon:hover::before {
          opacity: 1;
          transform: scale(1);
          background: ${T.bg.surface}80;
        }
        .app-shell-header-icon:active {
          transform: scale(.94);
          color: ${T.accent.primary};
        }
        .app-shell-header-icon:focus-visible {
          outline: 2px solid ${T.border.focus};
          outline-offset: -4px;
        }
        .app-shell-header-icon svg {
          position: relative;
          z-index: 1;
        }
        .app-shell-header-icon[data-active="true"] {
          color: ${T.accent.primary};
        }
        .app-shell-header-icon[data-primary="true"] {
          color: ${T.accent.primary};
        }
        .app-shell-header-icon[data-danger="true"] {
          color: ${T.accent.primary};
        }
        .app-shell-header-icon[data-danger="true"]:hover::before {
          background: ${T.accent.primaryDim};
        }
        .app-shell-header-icon:disabled {
          cursor: default;
          color: ${T.accent.primary};
          opacity: .34;
          transform: none;
        }
        .app-shell-header-icon:disabled::before {
          opacity: 0;
        }
        .demo-phase-control {
          position: relative;
          height: ${DEMO_CHIP_HEIGHT}px;
          width: ${DEMO_PHASE_CONTROL_WIDTH}px;
          min-width: ${DEMO_PHASE_CONTROL_WIDTH}px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-radius: 999px;
          color: ${T.status.amber};
          transition: color .18s cubic-bezier(.16,1,.3,1), background-color .18s cubic-bezier(.16,1,.3,1), box-shadow .18s cubic-bezier(.16,1,.3,1);
        }
        .demo-phase-control:hover {
          background: ${T.status.amberDim};
        }
        .demo-phase-control:focus-within {
          box-shadow: 0 0 0 2px ${T.status.amber}28;
        }
        .demo-phase-control__label {
          pointer-events: none;
          font-family: ${T.font.mono};
          font-size: 9px;
          font-weight: 900;
          line-height: 1;
          letter-spacing: 0;
          white-space: nowrap;
        }
        .demo-outline-button {
          height: ${DEMO_CHIP_HEIGHT}px;
          min-height: ${DEMO_CHIP_HEIGHT}px;
          min-width: 0;
          border: none;
          border-radius: 999px;
          background: transparent;
          color: ${T.status.amber};
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 3px;
          padding: ${DEMO_CHIP_VERTICAL_PADDING}px 4px;
          font-family: ${T.font.mono};
          font-size: 8.5px;
          font-weight: 900;
          line-height: 1;
          letter-spacing: 0;
          cursor: pointer;
          white-space: nowrap;
          transition: background-color .18s cubic-bezier(.16,1,.3,1), box-shadow .18s cubic-bezier(.16,1,.3,1);
        }
        .demo-outline-button:hover {
          background: ${T.status.amberDim};
        }
        .demo-outline-button:focus-visible {
          outline: 2px solid ${T.status.amber}3d;
          outline-offset: 1px;
        }
        .demo-outline-button svg {
          flex: 0 0 auto;
        }
      `}</style>
      <header
        role="banner"
        className="gesture-glass gesture-shadow-soft"
        style={{
          position: "relative",
          display: "grid",
          gridTemplateColumns: `${HEADER_SIDE_WIDTH}px minmax(0, 1fr) ${HEADER_SIDE_WIDTH}px`,
          columnGap: 8,
          alignItems: "center",
          padding: `calc(env(safe-area-inset-top, 0px) + 7px) 16px 10px 16px`,
          background: T.bg.navGlass,
          backdropFilter: "blur(28px) saturate(1.45)",
          WebkitBackdropFilter: "blur(28px) saturate(1.45)",
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <div
          style={{
            position: "absolute",
            bottom: -1,
            left: 0,
            right: 0,
            height: 1,
            background: T.border.subtle,
          }}
        />
        <div
          style={{
            minWidth: HEADER_SIDE_WIDTH,
            display: "flex",
            alignItems: "center",
            gap: 4,
            justifyContent: "flex-start",
          }}
        >
          <button type="button"
            onClick={() => setShowGuide((prev) => !prev)}
            className="app-shell-header-icon"
            data-active={showGuide ? "true" : undefined}
            aria-label={showGuide ? "Close Guide" : "Open Guide"}
          >
            <BookOpen size={19} strokeWidth={1.9} />
          </button>
          <button type="button"
            onClick={() => setPrivacyMode((prev) => !prev)}
            className="app-shell-header-icon"
            data-active={privacyMode ? "true" : undefined}
            aria-label={privacyMode ? "Disable Privacy Mode" : "Enable Privacy Mode"}
          >
            {privacyMode ? (
              <EyeOff size={19} strokeWidth={1.9} />
            ) : (
              <Eye size={19} strokeWidth={1.9} />
            )}
          </button>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            minWidth: 0,
            textAlign: "center",
            pointerEvents: "none",
            padding: "0 2px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 3,
              minWidth: 0,
              width: "100%",
            }}
          >
            <div
              style={{
                order: 2,
                fontSize: 8.5,
                fontWeight: 850,
                color: T.text.muted,
                letterSpacing: "0.075em",
                textTransform: "uppercase",
                fontFamily: T.font.display,
                opacity: 0.82,
                lineHeight: 1,
                width: "100%",
                maxWidth: "100%",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {getHeaderEyebrow(tab)}
            </div>
            <div
              style={{
                order: 1,
                fontSize: 17,
                fontWeight: 900,
                color: T.text.primary,
                letterSpacing: getTracking(17, "bold"),
                textShadow: "none",
                fontFamily: T.font.display,
                lineHeight: 1.04,
                width: "100%",
                maxWidth: "100%",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {getHeaderTitle(tab)}
            </div>
          </div>
        </div>

        <div
          style={{
            minWidth: HEADER_SIDE_WIDTH,
            display: "flex",
            alignItems: "center",
            gap: 4,
            justifyContent: "flex-end",
          }}
        >
          {tab === "chat" ? (
            <button type="button"
              onClick={requestClearAiChat}
              disabled={clearChatDisabled}
              className="app-shell-header-icon"
              data-danger={hasAiChatMessages ? "true" : undefined}
              aria-label="Clear chat"
              title={!hasAiChatMessages ? "Chat is empty" : "Clear chat"}
            >
              <Trash2 size={18} strokeWidth={1.9} />
            </button>
          ) : null}
          <button type="button"
            onClick={() => navTo("settings")}
            className="app-shell-header-icon"
            data-primary="true"
            aria-label="Open Settings"
          >
            <Settings2 size={19} strokeWidth={2} />
          </button>
        </div>
      </header>

      {demoActive ? (
        <div
          role="status"
          aria-label="Demo mode active"
          style={{
            minHeight: 28,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "3px clamp(8px, 3vw, 14px)",
            background: `linear-gradient(180deg, ${T.status.amberDim}, ${T.bg.navGlass})`,
            borderBottom: `1px solid ${T.status.amber}24`,
            color: T.status.amber,
            backdropFilter: "blur(28px) saturate(1.35)",
            WebkitBackdropFilter: "blur(28px) saturate(1.35)",
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 640,
              display: "grid",
              gridTemplateColumns: "auto minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span
              style={{
                height: DEMO_CHIP_HEIGHT,
                display: "inline-flex",
                alignItems: "center",
                padding: `${DEMO_CHIP_VERTICAL_PADDING}px ${DEMO_CHIP_HORIZONTAL_PADDING}px`,
                boxSizing: "border-box",
                borderRadius: 999,
                border: "none",
                background: "transparent",
                color: T.status.amber,
                fontFamily: T.font.mono,
                fontSize: 8,
                fontWeight: 900,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                whiteSpace: "nowrap",
              }}
            >
              Sample scenario
            </span>
            <span
              style={{
                minWidth: 0,
                color: T.text.secondary,
                fontSize: 10.5,
                fontWeight: 750,
                lineHeight: 1.2,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {currentDemoStage?.focus ? `${currentDemoStage.stageLabel}: ${currentDemoStage.focus} · Demo data, not your money` : "Demo data, not your money"}
            </span>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 4,
                minWidth: 0,
              }}
            >
              {hasDemoStagePicker ? (
                <span className="demo-phase-control">
                  <span className="demo-phase-control__label">
                    {currentDemoStageIndex >= 0 ? demoStages[currentDemoStageIndex]?.stageLabel : "Phase"}
                  </span>
                  <select
                    aria-label="Select demo phase"
                    data-demo-phase-select
                    value={demoStageId || ""}
                    onChange={(event) => {
                      const nextStageId = event.currentTarget.value;
                      if (!nextStageId || nextStageId === demoStageId) return;
                      void onSelectDemoStage?.(nextStageId);
                    }}
                    title={currentDemoStageIndex >= 0 ? demoStages[currentDemoStageIndex]?.name : "Demo phase"}
                    style={{
                      position: "absolute",
                      inset: 0,
                      height: DEMO_CHIP_HEIGHT,
                      minHeight: DEMO_CHIP_HEIGHT,
                      width: DEMO_PHASE_CONTROL_WIDTH,
                      minWidth: 0,
                      boxSizing: "border-box",
                      appearance: "none",
                      WebkitAppearance: "none",
                      border: "none",
                      background: "transparent",
                      color: T.status.amber,
                      borderRadius: 999,
                      fontFamily: T.font.mono,
                      fontSize: 9,
                      fontWeight: 900,
                      lineHeight: 1,
                      letterSpacing: 0,
                      opacity: 0,
                      padding: `${DEMO_CHIP_VERTICAL_PADDING}px 4px`,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      textAlign: "center",
                      textAlignLast: "center",
                    }}
                  >
                    {demoStages.map((stage) => (
                      <option key={stage.id} value={stage.id}>
                        {stage.focus ? `${stage.stageLabel} - ${stage.focus}` : stage.stageLabel}
                      </option>
                    ))}
                  </select>
                </span>
              ) : null}
              <button
                type="button"
                className="demo-outline-button"
                aria-expanded={demoOutlineOpen}
                aria-controls="demo-feature-outline"
                onClick={() => setDemoOutlineOpen((open) => !open)}
                title={demoOutlineOpen ? "Hide demo feature outline" : "Show demo feature outline"}
              >
                <ClipboardList size={11} strokeWidth={2.2} />
                Tour
                <ChevronDown
                  size={10}
                  strokeWidth={2.2}
                  style={{ transform: demoOutlineOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform .18s ease" }}
                />
              </button>
              <button
                type="button"
                data-demo-reset
                onClick={() => void onResetDemo?.()}
                style={{
                  height: DEMO_CHIP_HEIGHT,
                  minHeight: DEMO_CHIP_HEIGHT,
                  minWidth: 0,
                  width: "auto",
                  boxSizing: "border-box",
                  appearance: "none",
                  WebkitAppearance: "none",
                  border: "none",
                  background: "transparent",
                  color: T.status.amber,
                  borderRadius: 999,
                  fontFamily: T.font.mono,
                  fontSize: 8.5,
                  fontWeight: 900,
                  lineHeight: 1,
                  letterSpacing: 0,
                  padding: `${DEMO_CHIP_VERTICAL_PADDING}px 4px`,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {demoActive && demoOutlineOpen ? (
        <Suspense fallback={null}>
          <DemoTourPanel currentDemoStage={currentDemoStage} demoFeatureOutline={demoFeatureOutline} />
        </Suspense>
      ) : null}
      {confirmClearChat && typeof document !== "undefined" ? createPortal((
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-ai-chat-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            background: "rgba(0,0,0,0.75)",
            backdropFilter: "blur(20px)",
            WebkitBackdropFilter: "blur(20px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "calc(env(safe-area-inset-top, 0px) + 18px) 18px calc(env(safe-area-inset-bottom, 0px) + 18px)",
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 340,
              maxHeight: "min(80vh, calc(100dvh - 48px))",
              overflowY: "auto",
              background: T.bg.card,
              borderRadius: T.radius.xl,
              border: `1px solid ${T.border.subtle}`,
              padding: 24,
              boxShadow: "0 24px 48px rgba(0,0,0,0.6)",
            }}
          >
            <div id="clear-ai-chat-title" style={{ fontSize: 16, fontWeight: 800, marginBottom: 8, color: T.text.primary }}>
              Clear Ask AI chat?
            </div>
            <p style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.6, margin: "0 0 18px" }}>
              This deletes the current conversation from this device. This cannot be undone.
            </p>
            <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setConfirmClearChat(false)}
                style={{
                  flex: 1,
                  padding: "12px 0",
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.border.default}`,
                  background: "transparent",
                  color: T.text.secondary,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmClearAiChat}
                style={{
                  flex: 1,
                  padding: "12px 0",
                  borderRadius: T.radius.md,
                  border: "none",
                  background: T.status.red,
                  color: "white",
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: "pointer",
                }}
              >
                Clear Chat
              </button>
            </div>
          </div>
        </div>
      ), document.body) : null}
    </div>
  );
}
