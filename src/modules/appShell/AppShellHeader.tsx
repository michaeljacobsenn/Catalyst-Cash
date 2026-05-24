import { useEffect, useState } from "react";
import type { FocusEvent as ReactFocusEvent, RefObject } from "react";
import { Eye, EyeOff, Info, Settings, Trash2 } from "../icons";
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
  demoStages?: Array<{ id: string; name: string; stageLabel: string }>;
  onSelectDemoStage?: (stageId: string) => void | Promise<void>;
}

const HEADER_SIDE_WIDTH = 96;
const DEMO_CHIP_HEIGHT = 28;
const DEMO_CHIP_VERTICAL_PADDING = 0;
const DEMO_CHIP_HORIZONTAL_PADDING = 8;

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
  onSelectDemoStage,
}: AppShellHeaderProps) {
  const [hasAiChatMessages, setHasAiChatMessages] = useState(false);
  const [confirmClearChat, setConfirmClearChat] = useState(false);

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
  const hasDemoStagePicker = demoActive && demoStages.length > 0 && typeof onSelectDemoStage === "function";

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
      <header
        role="banner"
        className="gesture-glass gesture-shadow-soft"
        style={{
          position: "relative",
          display: "grid",
          gridTemplateColumns: `minmax(${HEADER_SIDE_WIDTH}px, 1fr) minmax(0, auto) minmax(${HEADER_SIDE_WIDTH}px, 1fr)`,
          columnGap: 8,
          alignItems: "center",
          padding: `calc(env(safe-area-inset-top, 0px) + 6px) 16px 10px 16px`,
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
            gap: 8,
            justifyContent: "flex-start",
          }}
        >
          <button type="button"
            onClick={tab === "chat" ? requestClearAiChat : () => setShowGuide((prev) => !prev)}
            disabled={clearChatDisabled}
            className="gesture-glass"
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              border: `1px solid ${tab === "chat" ? T.border.default : showGuide ? T.border.focus : T.border.default}`,
              background: tab === "chat" ? T.bg.glass : showGuide ? T.bg.surface : T.bg.glass,
              backdropFilter: "blur(14px)",
              WebkitBackdropFilter: "blur(14px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: clearChatDisabled ? "default" : "pointer",
              color: tab === "chat" ? T.text.dim : showGuide ? T.accent.primary : T.text.dim,
              transition: "color .2s, border-color .2s",
              opacity: clearChatDisabled ? 0.45 : 1,
            }}
            aria-label={tab === "chat" ? "Clear chat" : showGuide ? "Close Guide" : "Open Guide"}
            title={tab === "chat" && !hasAiChatMessages ? "Chat is empty" : undefined}
          >
            {tab === "chat" ? <Trash2 size={18} strokeWidth={1.8} /> : <Info size={18} strokeWidth={1.8} />}
          </button>
          <button type="button"
            onClick={() => setPrivacyMode((prev) => !prev)}
            className="gesture-glass"
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              border: `1px solid ${privacyMode ? T.border.focus : T.border.default}`,
              background: privacyMode ? T.bg.surface : T.bg.glass,
              backdropFilter: "blur(14px)",
              WebkitBackdropFilter: "blur(14px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              color: privacyMode ? T.accent.primary : T.text.dim,
              transition: "color .2s, border-color .2s",
            }}
            aria-label={privacyMode ? "Disable Privacy Mode" : "Enable Privacy Mode"}
          >
            {privacyMode ? <EyeOff size={18} strokeWidth={1.8} /> : <Eye size={18} strokeWidth={1.8} />}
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
            padding: "0 4px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
              minWidth: 0,
            }}
          >
            <div
              style={{
                fontSize: 9,
                fontWeight: 800,
                color: T.text.dim,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                fontFamily: T.font.mono,
                opacity: 0.9,
                lineHeight: 1.1,
                maxWidth: "100%",
                whiteSpace: "normal",
                overflowWrap: "anywhere",
              }}
            >
              {getHeaderEyebrow(tab)}
            </div>
            <div
              style={{
                fontSize: 17,
                fontWeight: 850,
                color: T.text.primary,
                letterSpacing: getTracking(16, "bold"),
                textShadow: `0 2px 10px ${T.accent.primaryGlow}`,
                fontFamily: T.font.display,
                lineHeight: 1.1,
                maxWidth: "100%",
                whiteSpace: "normal",
                overflowWrap: "anywhere",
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
            gap: 8,
            justifyContent: "flex-end",
          }}
        >
          <button type="button"
            onClick={() => navTo("settings")}
            className="gesture-glass"
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              border: `1px solid ${T.accent.primarySoft}`,
              background: `linear-gradient(180deg, ${T.accent.primaryDim}, ${T.bg.card})`,
              backdropFilter: "blur(14px)",
              WebkitBackdropFilter: "blur(14px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              color: T.accent.primary,
              transition: "color .2s, border-color .2s",
            }}
            aria-label="Open Settings"
          >
            <Settings size={18} strokeWidth={1.8} />
          </button>
        </div>
      </header>

      {demoActive ? (
        <div
          role="status"
          aria-label="Demo mode active"
          style={{
            minHeight: 32,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "4px 16px",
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
              gap: 8,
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
                border: `1px solid ${T.status.amber}35`,
                background: T.status.amberDim,
                color: T.status.amber,
                fontFamily: T.font.mono,
                fontSize: 9,
                fontWeight: 900,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                whiteSpace: "nowrap",
              }}
            >
              Demo
            </span>
            <span
              style={{
                minWidth: 0,
                color: T.text.secondary,
                fontSize: 11,
                fontWeight: 750,
                lineHeight: 1.2,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              Sample finances are active
            </span>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 6,
                minWidth: 0,
              }}
            >
              {hasDemoStagePicker ? (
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
                    height: DEMO_CHIP_HEIGHT,
                    minHeight: DEMO_CHIP_HEIGHT,
                    width: 92,
                    boxSizing: "border-box",
                    appearance: "none",
                    WebkitAppearance: "none",
                    border: `1px solid ${T.status.amber}32`,
                    background: T.bg.navGlass,
                    color: T.status.amber,
                    borderRadius: 999,
                    fontFamily: T.font.mono,
                    fontSize: 10,
                    fontWeight: 900,
                    lineHeight: 1,
                    letterSpacing: 0,
                    padding: `${DEMO_CHIP_VERTICAL_PADDING}px 12px`,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    textAlign: "center",
                    textAlignLast: "center",
                  }}
                >
                  {demoStages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {stage.stageLabel}
                    </option>
                  ))}
                </select>
              ) : null}
              <button
                type="button"
                data-demo-reset
                onClick={() => void onResetDemo?.()}
                style={{
                  height: DEMO_CHIP_HEIGHT,
                  minHeight: DEMO_CHIP_HEIGHT,
                  boxSizing: "border-box",
                  appearance: "none",
                  WebkitAppearance: "none",
                  border: `1px solid ${T.status.amber}30`,
                  background: "transparent",
                  color: T.status.amber,
                  borderRadius: 999,
                  fontFamily: T.font.mono,
                  fontSize: 10,
                  fontWeight: 900,
                  lineHeight: 1,
                  letterSpacing: 0,
                  padding: `${DEMO_CHIP_VERTICAL_PADDING}px 10px`,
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
      {confirmClearChat ? (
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
            padding: 24,
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 340,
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
      ) : null}
    </div>
  );
}
