import { animate, motion, useMotionValue, useReducedMotion, useTransform, type PanInfo } from "framer-motion";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { T } from "../constants.js";
import type { AppTab, NavViewState } from "../contexts/NavigationContext.js";
import { X } from "../icons";
import { clamp } from "../mathHelpers.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

interface GuideModalProps {
  onClose?: () => void;
  onDismissStart?: () => void;
  onNavigate?: (newTab: AppTab, viewState?: NavViewState | null) => void;
  proEnabled?: boolean;
}

interface GuideDestination {
  tab: AppTab;
  viewState?: NavViewState;
}

interface GuideMessage {
  type?: unknown;
  action?: unknown;
}

const GUIDE_DESTINATIONS: Record<string, GuideDestination> = {
  open_home: { tab: "dashboard" },
  open_audit: { tab: "audit" },
  open_input: { tab: "input" },
  open_cashflow: { tab: "cashflow" },
  open_bills: { tab: "cashflow", viewState: { cashflowView: "renewals" } },
  open_budget: { tab: "cashflow", viewState: { cashflowView: "budget" } },
  open_calendar: { tab: "cashflow", viewState: { cashflowView: "calendar" } },
  open_portfolio: { tab: "portfolio" },
  open_chat: { tab: "chat" },
  open_settings: { tab: "settings" },
  open_security: { tab: "settings", viewState: { settingsMenu: "security" } },
  open_backup: { tab: "settings", viewState: { settingsMenu: "backup" } },
  open_trust: { tab: "settings", viewState: { settingsMenu: "trust" } },
};

export default function GuideModal({
  onClose: onExplicitClose,
  onDismissStart,
  onNavigate,
  proEnabled = false,
}: GuideModalProps) {
  const [isDismissing, setIsDismissing] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [iframeReady, setIframeReady] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window === "undefined" ? 900 : window.innerHeight || 900
  );
  const reduceMotion = useReducedMotion();
  const paneY = useMotionValue(0);
  const backdropOpacity = useTransform(
    paneY,
    (latest) => clamp(1 - latest / Math.max(viewportHeight * 0.92, 1), 0.08, 1)
  );
  const dismissTarget = useMemo(
    () => viewportHeight + Math.min(88, viewportHeight * 0.16),
    [viewportHeight]
  );
  const panStartOffsetRef = useRef(0);
  const animationRef = useRef<ReturnType<typeof animate> | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const stopSheetAnimation = useCallback(() => {
    animationRef.current?.stop();
    animationRef.current = null;
  }, []);

  const finalizeClose = useCallback(() => {
    onExplicitClose?.();
  }, [onExplicitClose]);

  const animateToRest = useCallback(() => {
    stopSheetAnimation();
    if (reduceMotion) {
      paneY.set(0);
      return;
    }
    animationRef.current = animate(paneY, 0, {
      type: "spring",
      stiffness: 520,
      damping: 42,
      mass: 0.94,
    });
  }, [paneY, reduceMotion, stopSheetAnimation]);

  const animateClose = useCallback((velocity = 0) => {
    if (isDismissing) return;
    setIsDismissing(true);
    onDismissStart?.();
    stopSheetAnimation();
    if (reduceMotion) {
      paneY.set(dismissTarget);
      finalizeClose();
      return;
    }
    animationRef.current = animate(paneY, dismissTarget, {
      type: "spring",
      stiffness: 420,
      damping: 34,
      mass: 0.92,
      velocity,
      onComplete: finalizeClose,
    });
  }, [
    dismissTarget,
    finalizeClose,
    isDismissing,
    onDismissStart,
    paneY,
    reduceMotion,
    stopSheetAnimation,
  ]);

  const handleHeaderPanStart = useCallback(() => {
    if (isDismissing) return;
    stopSheetAnimation();
    panStartOffsetRef.current = paneY.get();
  }, [isDismissing, paneY, stopSheetAnimation]);

  const handleHeaderPan = useCallback((
    _event: PointerEvent | TouchEvent | MouseEvent,
    info: PanInfo
  ) => {
    if (isDismissing) return;
    paneY.set(Math.max(0, panStartOffsetRef.current + info.offset.y));
  }, [isDismissing, paneY]);

  const handleHeaderPanEnd = useCallback((
    _event: PointerEvent | TouchEvent | MouseEvent,
    info: PanInfo
  ) => {
    if (isDismissing) return;
    const finalOffset = Math.max(0, panStartOffsetRef.current + info.offset.y);
    if (finalOffset >= viewportHeight * 0.28 || info.velocity.y >= 900) {
      animateClose(info.velocity.y);
      return;
    }
    animateToRest();
  }, [animateClose, animateToRest, isDismissing, viewportHeight]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent<GuideMessage>) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      if (event.data?.type !== "CATALYST_GUIDE_ACTION") return;
      const action = typeof event.data.action === "string" ? event.data.action : "";

      if (action === "open_upgrade") {
        if (!proEnabled) setShowUpgrade(true);
        return;
      }

      const destination = GUIDE_DESTINATIONS[action];
      if (!destination) return;
      onNavigate?.(destination.tab, destination.viewState ?? null);
      animateClose();
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [animateClose, onNavigate, proEnabled]);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const previousOverflow = document.body.style.overflow;
    const backgroundChanges: Array<{
      element: HTMLElement;
      ariaHidden: string | null;
      inert: boolean;
    }> = [];
    let activeBranch: HTMLElement | null = dialogRef.current;

    while (activeBranch?.parentElement) {
      const parent = activeBranch.parentElement;
      Array.from(parent.children).forEach((sibling) => {
        if (
          !(sibling instanceof HTMLElement) ||
          sibling === activeBranch ||
          sibling.dataset.guideBackdrop === "true"
        ) {
          return;
        }
        backgroundChanges.push({
          element: sibling,
          ariaHidden: sibling.getAttribute("aria-hidden"),
          inert: Boolean(sibling.inert),
        });
        sibling.setAttribute("aria-hidden", "true");
        sibling.inert = true;
      });
      if (parent === document.body) break;
      activeBranch = parent;
    }

    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        animateClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      backgroundChanges.reverse().forEach(({ element, ariaHidden, inert }) => {
        if (ariaHidden === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
        element.inert = inert;
      });
      previousFocus?.focus();
    };
  }, [animateClose]);

  useEffect(() => {
    const handleResize = () => setViewportHeight(window.innerHeight || 900);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => () => stopSheetAnimation(), [stopSheetAnimation]);

  const guideTheme = T._mode === "light" ? "light" : "dark";
  const guideUrl = `${proEnabled ? "/CatalystCash-Guide-Pro.html" : "/CatalystCash-Guide-Free.html"}?theme=${guideTheme}`;
  const sheetBackground = T.bg.base;
  const headerBackground = T.bg.navGlass;

  useEffect(() => {
    setIframeReady(false);
  }, [guideUrl]);

  return (
    <>
      <motion.div
        aria-hidden="true"
        data-guide-backdrop="true"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.18 }}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 200,
          background: "rgba(0,0,0,0.82)",
          backdropFilter: "blur(18px) saturate(1.5)",
          WebkitBackdropFilter: "blur(18px) saturate(1.5)",
          opacity: backdropOpacity,
          pointerEvents: "auto",
        }}
        onClick={() => animateClose()}
      />

      <motion.div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-dialog-title"
        tabIndex={-1}
        data-guide-dialog="true"
        className="swipe-down-pane"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 201,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          width: "100%",
          boxSizing: "border-box",
          background: sheetBackground,
          touchAction: "none",
          willChange: "transform",
          pointerEvents: isDismissing ? "none" : "auto",
          outline: "none",
          y: paneY,
        }}
      >
        <span
          tabIndex={0}
          data-guide-focus-start="true"
          onFocus={() => iframeRef.current?.focus()}
          style={{ position: "fixed", width: 1, height: 1, overflow: "hidden", opacity: 0 }}
        />

        <motion.header
          data-guide-pinned-header="true"
          onPanStart={handleHeaderPanStart}
          onPan={handleHeaderPan}
          onPanEnd={handleHeaderPanEnd}
          style={{
            position: "relative",
            zIndex: 2,
            flexShrink: 0,
            display: "grid",
            gridTemplateColumns: "44px minmax(0, 1fr) 44px",
            alignItems: "center",
            minHeight: 70,
            padding: "calc(env(safe-area-inset-top, 0px) + 6px) 10px 7px",
            borderBottom: `1px solid ${T.border.subtle}`,
            background: headerBackground,
            backdropFilter: "blur(20px) saturate(145%)",
            WebkitBackdropFilter: "blur(20px) saturate(145%)",
            userSelect: "none",
            touchAction: "none",
          }}
        >
          <span aria-hidden="true" />
          <div style={{ minWidth: 0, display: "grid", justifyItems: "center", gap: 5 }}>
            <span
              aria-hidden="true"
              style={{
                width: 36,
                height: 4,
                borderRadius: 999,
                background: T.border.default,
              }}
            />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, minWidth: 0 }}>
              <h1
                id="guide-dialog-title"
                style={{
                  margin: 0,
                  color: T.text.primary,
                  fontFamily: T.font.display,
                  fontSize: 17,
                  fontWeight: 900,
                  letterSpacing: "-0.015em",
                  lineHeight: 1.15,
                }}
              >
                Help & Guide
              </h1>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  minHeight: 22,
                  padding: "3px 7px",
                  border: `1px solid ${T.accent.primary}42`,
                  borderRadius: 999,
                  background: T.accent.primaryDim,
                  color: T.accent.primary,
                  fontFamily: T.font.mono,
                  fontSize: 8.5,
                  fontWeight: 900,
                  letterSpacing: "0.07em",
                  textTransform: "uppercase",
                }}
              >
                {proEnabled ? "Pro" : "Free"}
              </span>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close Help and Guide"
            onClick={() => animateClose()}
            onPointerDown={(event) => event.stopPropagation()}
            style={{
              justifySelf: "end",
              display: "grid",
              placeItems: "center",
              width: 44,
              minWidth: 44,
              height: 44,
              minHeight: 44,
              padding: 0,
              border: "none",
              borderRadius: 14,
              background: "transparent",
              color: T.text.secondary,
              cursor: "pointer",
            }}
          >
            <X size={17} />
          </button>
        </motion.header>

        <div
          data-guide-frame-shell="true"
          style={{
            position: "relative",
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
            background: sheetBackground,
            touchAction: "pan-y",
          }}
        >
          {!iframeReady && (
            <div
              data-guide-loading="true"
              style={{
                position: "absolute",
                inset: 0,
                zIndex: 1,
                display: "grid",
                placeItems: "center",
                padding: 24,
                background: sheetBackground,
                pointerEvents: "none",
              }}
            >
              <div style={{ display: "grid", justifyItems: "center", gap: 12, textAlign: "center" }}>
                <span
                  className="spin"
                  aria-hidden="true"
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 999,
                    border: `2px solid ${T.border.default}`,
                    borderTopColor: T.accent.primary,
                  }}
                />
                <div>
                  <div style={{ color: T.text.primary, fontSize: 14, fontWeight: 850 }}>Loading Help & Guide</div>
                  <div style={{ marginTop: 3, color: T.text.dim, fontSize: 11.5 }}>Finding the shortest path for your plan.</div>
                </div>
              </div>
            </div>
          )}
          <iframe
            ref={iframeRef}
            key={guideUrl}
            src={guideUrl}
            title="Catalyst Cash Help and Guide"
            onLoad={(event) => {
              event.currentTarget.contentWindow?.scrollTo(0, 0);
              setIframeReady(true);
            }}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              border: "none",
              display: "block",
              background: sheetBackground,
              opacity: iframeReady ? 1 : 0,
              transition: reduceMotion ? "none" : "opacity 0.18s ease",
            }}
          />
        </div>

        <span
          tabIndex={0}
          data-guide-focus-end="true"
          onFocus={() => closeButtonRef.current?.focus()}
          style={{ position: "fixed", width: 1, height: 1, overflow: "hidden", opacity: 0 }}
        />
      </motion.div>

      {showUpgrade && !proEnabled && (
        <Suspense fallback={null}>
          <LazyProPaywall onClose={() => setShowUpgrade(false)} source="default" />
        </Suspense>
      )}
    </>
  );
}
