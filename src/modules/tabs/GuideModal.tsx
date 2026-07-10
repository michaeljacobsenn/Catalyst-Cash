import { animate,motion,useMotionValue,useTransform,type PanInfo } from "framer-motion";
import { Suspense,lazy,useCallback,useEffect,useMemo,useRef,useState } from "react";
import { APP_VERSION,T } from "../constants.js";
import { PLAN_FACTS } from "../guides/guideData.js";
import { X } from "../icons";
import { CATALYST_METHOD_LOOP_GLYPH, getEducationCopy } from "../methodFraming.js";
import UiGlyph from "../UiGlyph.js";
import { clamp } from "../mathHelpers.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

interface GuideModalProps {
  onClose?: () => void;
  onDismissStart?: () => void;
  proEnabled?: boolean;
}

export default function GuideModal({ onClose: onExplicitClose, onDismissStart, proEnabled = false }: GuideModalProps) {
  const educationCopy = getEducationCopy();
  const [isDismissing, setIsDismissing] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [iframeReady, setIframeReady] = useState(false);
  const [viewportSize, setViewportSize] = useState(() => ({
    height: typeof window === "undefined" ? 900 : window.innerHeight || 900,
    width: typeof window === "undefined" ? 390 : window.innerWidth || 390,
  }));
  const viewportHeight = viewportSize.height;
  const compactGuideHeader = viewportSize.width <= 640;
  const paneY = useMotionValue(0);
  const panStartOffsetRef = useRef(0);
  const animationRef = useRef<ReturnType<typeof animate> | null>(null);

  const backdropOpacity = useTransform(paneY, (latest) => clamp(1 - latest / Math.max(viewportHeight * 0.92, 1), 0.08, 1));
  const dismissTarget = useMemo(() => viewportHeight + Math.min(88, viewportHeight * 0.16), [viewportHeight]);

  const stopSheetAnimation = useCallback(() => {
    animationRef.current?.stop();
    animationRef.current = null;
  }, []);

  const finalizeClose = useCallback(() => {
    onExplicitClose?.();
  }, [onExplicitClose]);

  const animateToRest = useCallback(() => {
    stopSheetAnimation();
    animationRef.current = animate(paneY, 0, {
      type: "spring",
      stiffness: 520,
      damping: 42,
      mass: 0.94,
    });
  }, [paneY, stopSheetAnimation]);

  const animateClose = useCallback((velocity = 0) => {
    if (isDismissing) return;
    setIsDismissing(true);
    onDismissStart?.();
    stopSheetAnimation();
    animationRef.current = animate(paneY, dismissTarget, {
      type: "spring",
      stiffness: 420,
      damping: 34,
      mass: 0.92,
      velocity,
      onComplete: finalizeClose,
    });
  }, [dismissTarget, finalizeClose, isDismissing, onDismissStart, paneY, stopSheetAnimation]);

  const handleHeaderPanStart = useCallback(() => {
    if (isDismissing) return;
    stopSheetAnimation();
    panStartOffsetRef.current = paneY.get();
  }, [isDismissing, paneY, stopSheetAnimation]);

  const handleHeaderPan = useCallback((_event: PointerEvent | TouchEvent | MouseEvent, info: PanInfo) => {
    if (isDismissing) return;
    const next = Math.max(0, panStartOffsetRef.current + info.offset.y);
    paneY.set(next);
  }, [isDismissing, paneY]);

  const handleHeaderPanEnd = useCallback((_event: PointerEvent | TouchEvent | MouseEvent, info: PanInfo) => {
    if (isDismissing) return;
    const finalOffset = Math.max(0, panStartOffsetRef.current + info.offset.y);
    const shouldDismiss = finalOffset >= viewportHeight * 0.28 || info.velocity.y >= 900;
    if (shouldDismiss) {
      animateClose(info.velocity.y);
      return;
    }
    animateToRest();
  }, [animateClose, animateToRest, isDismissing, viewportHeight]);

  // Listen for swipe-down message from iframe content
  useEffect(() => {
    const handleMessage = (e: MessageEvent<{ type?: string }>) => {
      if (e.data?.type === "DISMISS_GUIDE") {
        animateClose();
      } else if (e.data?.type === "OPEN_UPGRADE" && !proEnabled) {
        setShowUpgrade(true);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [animateClose, proEnabled]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        animateClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [animateClose]);

  useEffect(() => {
    const handleResize = () => setViewportSize({
      height: window.innerHeight || 900,
      width: window.innerWidth || 390,
    });
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => () => stopSheetAnimation(), [stopSheetAnimation]);

  const guideTheme = T._mode === "light" ? "light" : "dark";
  const guideUrl = `${proEnabled ? "/CatalystCash-Guide-Pro.html" : "/CatalystCash-Guide-Free.html"}?theme=${guideTheme}`;
  const plan = proEnabled ? PLAN_FACTS.pro : PLAN_FACTS.free;
  const sheetBackground = guideTheme === "light" ? "#F5F8FC" : "#06080F";
  const loadingBackground = guideTheme === "light" ? "#F8FBFF" : "#06080F";
  const headerPalette = proEnabled
    ? {
        surface: guideTheme === "light" ? "#FBFAF6" : "#080A12",
        line: guideTheme === "light" ? "rgba(168,122,42,0.18)" : "rgba(248,231,161,0.16)",
        textPrimary: guideTheme === "light" ? "#17202C" : "#F9FAFB",
        textSecondary: guideTheme === "light" ? "rgba(60,69,82,0.74)" : "rgba(236,239,245,0.72)",
        textTertiary: guideTheme === "light" ? "rgba(92,103,119,0.66)" : "rgba(236,239,245,0.48)",
        badgeColor: guideTheme === "light" ? "#8B651B" : "#EAC36A",
        badgeBg: "transparent",
        badgeBorder: guideTheme === "light" ? "rgba(168,122,42,0.24)" : "rgba(234,195,106,0.28)",
      }
    : {
        surface: guideTheme === "light" ? "#F8FBFA" : "#080A12",
        line: guideTheme === "light" ? "rgba(35,137,99,0.16)" : "rgba(134,234,212,0.14)",
        textPrimary: guideTheme === "light" ? "#17202C" : "#F9FAFB",
        textSecondary: guideTheme === "light" ? "rgba(60,69,82,0.74)" : "rgba(236,239,245,0.72)",
        textTertiary: guideTheme === "light" ? "rgba(92,103,119,0.66)" : "rgba(236,239,245,0.48)",
        badgeColor: guideTheme === "light" ? "#237A5A" : "#58DDAA",
        badgeBg: "transparent",
        badgeBorder: guideTheme === "light" ? "rgba(35,137,99,0.24)" : "rgba(88,221,170,0.28)",
      };

  useEffect(() => {
    setIframeReady(false);
  }, [guideUrl]);

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 200,
          background: "rgba(0,0,0,0.85)",
          backdropFilter: "blur(24px) saturate(1.8)",
          WebkitBackdropFilter: "blur(24px) saturate(1.8)",
          opacity: backdropOpacity,
          pointerEvents: "auto",
        }}
        onClick={() => animateClose()}
      />
      <motion.div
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
          y: paneY,
        }}
      >
        <motion.div
          initial={{ y: 64, scale: 0.988, opacity: 0.96 }}
          animate={{ y: 0, scale: 1, opacity: 1 }}
          transition={{
            type: "spring",
            stiffness: 420,
            damping: 34,
            mass: 0.95,
          }}
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
          transformOrigin: "center top",
          willChange: "transform, opacity",
        }}>
          <motion.div
            data-guide-pinned-header="true"
            onPanStart={handleHeaderPanStart}
            onPan={handleHeaderPan}
            onPanEnd={handleHeaderPanEnd}
            style={{
              padding: compactGuideHeader
                ? `calc(env(safe-area-inset-top, 20px) + 3px) 10px 6px`
                : `calc(env(safe-area-inset-top, 20px) + 6px) 14px 9px`,
              background: headerPalette.surface,
              borderBottom: `1px solid ${headerPalette.line}`,
              flexShrink: 0,
              display: "grid",
              gridTemplateColumns: compactGuideHeader ? "36px minmax(0, 1fr) 36px" : "40px minmax(0, 1fr) 40px",
              alignItems: "center",
              gap: compactGuideHeader ? 4 : 8,
              userSelect: "none",
              touchAction: "none",
              position: "relative",
            }}
          >
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
                gap: compactGuideHeader ? 4 : 7,
                cursor: "grab",
                touchAction: "none",
                gridColumn: "2",
              }}
            >
              <div style={{ display: "flex", justifyContent: "center" }}>
                <div
                  style={{
                    width: compactGuideHeader ? 32 : 38,
                    height: compactGuideHeader ? 4 : 5,
                    borderRadius: 999,
                    background: guideTheme === "light" ? "rgba(23,32,44,0.16)" : "rgba(255,255,255,0.16)",
                  }}
                />
              </div>
              <div style={{ minWidth: 0, textAlign: "center" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 9, flexWrap: "wrap" }}>
                  <h1 style={{ fontSize: compactGuideHeader ? 17 : 18, fontWeight: 820, color: headerPalette.textPrimary, margin: 0, letterSpacing: 0, lineHeight: 1.05 }}>
                    Catalyst Cash Guide
                  </h1>
                  <span
                    style={{
                      fontSize: 9,
                      color: headerPalette.badgeColor,
                      fontFamily: T.font.mono,
                      fontWeight: 800,
                      letterSpacing: "0.09em",
                      textTransform: "uppercase",
                      border: `1px solid ${headerPalette.badgeBorder}`,
                      background: headerPalette.badgeBg,
                      padding: "2px 7px",
                      borderRadius: 999,
                      lineHeight: 1.2,
                    }}
                  >
                    {plan.label}
                  </span>
                </div>
              </div>
            </div>
            <button type="button"
              onClick={() => animateClose()}
              onPointerDown={(event) => event.stopPropagation()}
              onTouchStart={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
              style={{
                width: compactGuideHeader ? 36 : 40,
                minWidth: compactGuideHeader ? 36 : 40,
                height: compactGuideHeader ? 36 : 40,
                minHeight: compactGuideHeader ? 36 : 40,
                borderRadius: 999,
                border: "none",
                background: "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                color: headerPalette.textSecondary,
                transition: "opacity 0.18s, color 0.18s, background 0.18s",
                flexShrink: 0,
                position: "relative",
                zIndex: 1,
                gridColumn: "3",
                justifySelf: "end",
              }}
            >
              <X size={16} />
            </button>
          </motion.div>

          <div data-guide-scroll-shell="true" style={{ flex: 1, minHeight: 0, position: "relative", background: sheetBackground, overflow: "hidden", touchAction: "pan-y" }}>
            <div data-guide-scroll-body="true" style={{ height: "100%", minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", background: sheetBackground }}>
              <section
                data-guide-method-section="true"
                aria-labelledby="guide-method-title"
                style={{
                  padding: compactGuideHeader ? "10px 12px 9px" : "15px 20px 14px",
                  borderBottom: `1px solid ${headerPalette.line}`,
                  background: headerPalette.surface,
                }}
              >
                <div style={{ maxWidth: 920, margin: "0 auto" }}>
                  <div style={{ display: "flex", alignItems: "flex-start", gap: compactGuideHeader ? 8 : 12, marginBottom: compactGuideHeader ? 7 : 10 }}>
                    <div
                      aria-hidden="true"
                      style={{
                        width: compactGuideHeader ? 28 : 34,
                        height: compactGuideHeader ? 28 : 34,
                        borderRadius: compactGuideHeader ? 10 : 12,
                        display: "grid",
                        placeItems: "center",
                        color: headerPalette.badgeColor,
                        border: `1px solid ${headerPalette.badgeBorder}`,
                        background: "transparent",
                        flexShrink: 0,
                      }}
                    >
                      <UiGlyph glyph={CATALYST_METHOD_LOOP_GLYPH} size={compactGuideHeader ? 14 : 16} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <h2 id="guide-method-title" style={{ margin: 0, fontSize: compactGuideHeader ? 13 : 15, lineHeight: 1.25, fontWeight: 850, color: headerPalette.textPrimary }}>
                        {educationCopy.methodTitle}
                      </h2>
                      <p style={{ margin: compactGuideHeader ? "3px 0 0" : "4px 0 0", fontSize: compactGuideHeader ? 10.75 : 12, lineHeight: compactGuideHeader ? 1.35 : 1.45, color: headerPalette.textSecondary }}>{educationCopy.guideIntro}</p>
                      <span
                        style={{
                          display: "block",
                          marginTop: compactGuideHeader ? 4 : 6,
                          fontSize: compactGuideHeader ? 8 : 9.5,
                          color: headerPalette.textTertiary,
                          fontFamily: T.font.mono,
                          fontWeight: 700,
                          letterSpacing: "0.06em",
                        }}
                      >
                        CATALYST CASH v{APP_VERSION} | {plan.audits} | {plan.chats}
                      </span>
                    </div>
                  </div>
                  <div
                    data-guide-method-steps="true"
                    style={{
                      display: "grid",
                      gridTemplateColumns: compactGuideHeader ? "repeat(3, minmax(0, 1fr))" : "repeat(auto-fit, minmax(180px, 1fr))",
                      gap: compactGuideHeader ? 6 : 10,
                    }}
                  >
                    {educationCopy.methodSteps.map((step, index) => (
                      <div
                        key={step.id}
                        style={{
                          display: "grid",
                          gridTemplateColumns: compactGuideHeader ? "1fr" : "28px minmax(0, 1fr)",
                          gap: compactGuideHeader ? 4 : 8,
                          alignItems: "start",
                          justifyItems: compactGuideHeader ? "center" : undefined,
                          textAlign: compactGuideHeader ? "center" : "left",
                        }}
                      >
                        <div
                          aria-hidden="true"
                          style={{
                            width: compactGuideHeader ? 22 : 24,
                            height: compactGuideHeader ? 22 : 24,
                            borderRadius: 8,
                            display: "grid",
                            placeItems: "center",
                            color: headerPalette.badgeColor,
                            border: `1px solid ${headerPalette.badgeBorder}`,
                          }}
                        >
                          <UiGlyph glyph={step.glyph} size={compactGuideHeader ? 12 : 13} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", gap: compactGuideHeader ? 3 : 6, alignItems: "baseline", justifyContent: compactGuideHeader ? "center" : "flex-start", flexWrap: "wrap" }}>
                            <span style={{ fontSize: compactGuideHeader ? 8 : 9, fontFamily: T.font.mono, fontWeight: 800, color: headerPalette.textTertiary }}>0{index + 1}</span>
                            <strong style={{ fontSize: compactGuideHeader ? 10.5 : 12, lineHeight: 1.25, color: headerPalette.textPrimary }}>{step.title}</strong>
                          </div>
                          <p
                            data-guide-method-step-body="true"
                            style={{
                              display: compactGuideHeader ? "none" : "block",
                              margin: "3px 0 0",
                              fontSize: 11,
                              lineHeight: 1.35,
                              color: headerPalette.textSecondary,
                            }}
                          >
                            {step.body}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

            <div style={{ height: "100%", minHeight: 0, position: "relative", background: sheetBackground }}>
              {!iframeReady && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "grid",
                  placeItems: "center",
                  gap: 10,
                  padding: 24,
                  background: loadingBackground,
                  zIndex: 1,
                  pointerEvents: "none",
                }}
              >
                <div
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 14,
                    border: `1px solid ${T.border.default}`,
                    background: guideTheme === "light" ? "rgba(255,255,255,0.76)" : "rgba(255,255,255,0.04)",
                    display: "grid",
                    placeItems: "center",
                  }}
                >
                  <div
                    className="spin"
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 999,
                      border: "2px solid rgba(255,255,255,0.16)",
                      borderTopColor: proEnabled ? "#F8E7A1" : T.accent.emerald,
                    }}
                  />
                </div>
                <div style={{ textAlign: "center" }}>
                  <div style={{ color: T.text.primary, fontWeight: 700, fontSize: 14 }}>
                    Loading guide
                  </div>
                  <div style={{ color: T.text.dim, fontSize: 12, marginTop: 4 }}>
                    Setting up the simplest walkthrough for this plan.
                  </div>
                </div>
              </div>
              )}
              <iframe
                key={guideUrl}
                src={guideUrl}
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
                  backgroundColor: sheetBackground,
                  opacity: iframeReady ? 1 : 0,
                  transition: "opacity 0.22s ease",
                }}
                title="Catalyst Cash Guide"
                scrolling="yes"
              />
            </div>
            </div>
          </div>

          <div style={{ height: "env(safe-area-inset-bottom, 0px)", background: sheetBackground }} />
        </motion.div>
      </motion.div>

      {showUpgrade && !proEnabled && (
        <Suspense fallback={null}>
          <LazyProPaywall onClose={() => setShowUpgrade(false)} source="default" />
        </Suspense>
      )}
    </>
  );
}
