  import type { CSSProperties,KeyboardEvent as ReactKeyboardEvent,MouseEvent as ReactMouseEvent,ReactNode } from "react";
  import React,{ useEffect, useState } from "react";
  import { T } from "./constants.js";
  import { useTheme } from "./contexts/ThemeContext.js";

type FontWeight = "regular" | "bold" | number;
type CardVariant = "default" | "elevated" | "glass" | "accent";
type BadgeVariant = "green" | "amber" | "red" | "blue" | "purple" | "gray" | "teal" | "gold" | "outline" | "success";
type NoticeTone = "info" | "success" | "warning" | "error";

interface CardProps {
  children?: ReactNode;
  style?: CSSProperties;
  animate?: boolean;
  delay?: number;
  onClick?: (event: ReactMouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>) => void;
  variant?: CardVariant;
  className?: string;
}

interface LabelProps {
  children?: ReactNode;
  style?: CSSProperties;
}

interface BadgeProps {
  variant?: BadgeVariant;
  children?: ReactNode;
  style?: CSSProperties;
  size?: "sm" | "md" | "lg";
}

interface FormGroupProps {
  children?: ReactNode;
  label?: ReactNode;
  style?: CSSProperties;
}

interface FormRowProps {
  icon?: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  label?: ReactNode;
  children?: ReactNode;
  isLast?: boolean;
  onClick?: () => void;
  style?: CSSProperties;
}

interface SkeletonProps {
  width?: string | number;
  height?: string | number;
  borderRadius?: string | number;
  style?: CSSProperties;
  isCircle?: boolean;
}

interface InlineTooltipProps {
  term?: string;
  children?: ReactNode;
}

interface NoticeBannerProps {
  tone?: NoticeTone;
  title?: ReactNode;
  message?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  style?: CSSProperties;
}

interface ListSectionProps {
  children?: ReactNode;
  style?: CSSProperties;
}

interface ListRowProps {
  icon?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  value?: ReactNode;
  action?: ReactNode;
  onClick?: () => void;
  style?: CSSProperties;
  isLast?: boolean;
}

// Haptics are reserved for explicit semantic flows. Avoid delegated button
// feedback so routine navigation and form taps stay quiet.
export function useGlobalHaptics() {
  useEffect(() => undefined, []);
}

// Font-size-based letter-spacing helper.
export const getTracking = (fontSize: number, weight: FontWeight = "regular") => {
  let tracking =
    fontSize <= 10 ? 0.04
    : fontSize <= 12 ? 0.02
    : fontSize <= 16 ? 0
    : fontSize <= 24 ? -0.015
    : fontSize <= 36 ? -0.025
    : -0.04;

  if (weight === "bold" || (typeof weight === "number" && weight >= 700)) {
    tracking += 0.005;
  }
  return `${tracking}em`;
};

export const isKeyboardEditableTarget = (target: Element | null): boolean => {
  if (!target) return false;

  const tagName = target.tagName.toLowerCase();
  const control = target as HTMLInputElement | HTMLTextAreaElement;
  if (control.disabled || control.readOnly) return false;
  if (tagName === "textarea") return true;
  if (tagName === "input") {
    const nonKeyboardTypes = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);
    return !nonKeyboardTypes.has((control as HTMLInputElement).type.toLowerCase());
  }

  const contentEditable = target.getAttribute("contenteditable")?.toLowerCase();
  return contentEditable === "" || contentEditable === "true" || contentEditable === "plaintext-only";
};

interface ViewportKeyboardStateInput {
  stableHeight: number;
  baselineWidth: number;
  layoutWidth: number;
  layoutHeight: number;
  viewportHeight: number;
  offsetTop: number;
  editableFocused: boolean;
  resetBaseline?: boolean;
}

export const resolveViewportKeyboardState = ({
  stableHeight,
  baselineWidth,
  layoutWidth,
  layoutHeight,
  viewportHeight,
  offsetTop,
  editableFocused,
  resetBaseline = false,
}: ViewportKeyboardStateInput) => {
  const widthChanged = baselineWidth > 0 && layoutWidth > 0 && Math.abs(layoutWidth - baselineWidth) > 1;
  const baselineCandidate = Math.max(0, layoutHeight, viewportHeight + offsetTop);
  const nextStableHeight = resetBaseline || widthChanged || stableHeight <= 0
    ? baselineCandidate
    : Math.max(stableHeight, baselineCandidate);
  const measuredOverlap = Math.max(0, nextStableHeight - viewportHeight - offsetTop);
  const keyboardOpen = editableFocused && measuredOverlap > 80;

  return {
    stableHeight: nextStableHeight,
    baselineWidth: layoutWidth || baselineWidth,
    keyboardOverlap: keyboardOpen ? measuredOverlap : 0,
    keyboardOpen,
  };
};

export const GlobalStyles = () => {
  const theme = useTheme();
  const isLightMode = theme._mode === "light";
  const appShellBackground = isLightMode
    ? `radial-gradient(circle at top left, rgba(94,121,201,0.12), transparent 34%), radial-gradient(circle at top right, rgba(41,149,106,0.10), transparent 30%), linear-gradient(180deg, #FBFCFE 0%, ${theme.bg.base} 42%, #EEF3F9 100%)`
    : `radial-gradient(circle at top left, rgba(109,142,217,0.16), transparent 32%), radial-gradient(circle at top right, rgba(79,188,140,0.12), transparent 28%), linear-gradient(180deg, #050911 0%, ${theme.bg.base} 44%, #0B1320 100%)`;
  const inputShadow = isLightMode
    ? "inset 0 1px 0 rgba(255,255,255,0.92), 0 8px 22px rgba(148,163,184,0.12)"
    : "inset 0 1px 0 rgba(255,255,255,0.03), 0 4px 12px rgba(0,0,0,0.08)";
  const inputFocusShadow = isLightMode
    ? `0 0 0 2px ${theme.accent.primaryDim}, 0 10px 22px rgba(94,121,201,0.08)`
    : `0 0 0 2px ${theme.accent.primaryDim}, 0 8px 16px rgba(0,0,0,0.08)`;

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return undefined;

    let frame = 0;
    let stableLayoutHeight = Math.round(window.innerHeight || window.visualViewport?.height || 0);
    let baselineLayoutWidth = Math.round(window.innerWidth || window.visualViewport?.width || 0);
    const updateViewportVars = (resetBaseline = false) => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const viewport = window.visualViewport;
        const layoutHeight = Math.round(window.innerHeight || 0);
        const viewportHeight = Math.round(viewport?.height || layoutHeight || stableLayoutHeight || 0);
        const layoutWidth = Math.round(window.innerWidth || viewport?.width || 0);
        const width = Math.round(viewport?.width || layoutWidth || 0);
        const offsetTop = Math.round(viewport?.offsetTop || 0);
        const viewportState = resolveViewportKeyboardState({
          stableHeight: stableLayoutHeight,
          baselineWidth: baselineLayoutWidth,
          layoutWidth,
          layoutHeight,
          viewportHeight,
          offsetTop,
          editableFocused: isKeyboardEditableTarget(document.activeElement),
          resetBaseline,
        });
        stableLayoutHeight = viewportState.stableHeight;
        baselineLayoutWidth = viewportState.baselineWidth;
        const { keyboardOverlap, keyboardOpen } = viewportState;
        const height = stableLayoutHeight || layoutHeight || viewportHeight;
        if (height > 0) document.documentElement.style.setProperty("--cc-app-height", `${height}px`);
        if (width > 0) document.documentElement.style.setProperty("--cc-app-width", `${width}px`);
        document.documentElement.style.setProperty("--cc-keyboard-overlap", `${keyboardOverlap}px`);
        document.documentElement.toggleAttribute("data-keyboard-open", keyboardOpen);
      });
    };

    const updateAfterForeground = () => {
      updateViewportVars();
      window.setTimeout(updateViewportVars, 120);
      window.setTimeout(updateViewportVars, 420);
    };

    const updateAfterLayoutChange = () => {
      updateViewportVars(true);
      window.setTimeout(() => updateViewportVars(true), 120);
      window.setTimeout(() => updateViewportVars(true), 420);
    };

    const updateForViewportEvent = () => updateViewportVars();

    updateViewportVars();
    window.addEventListener("resize", updateForViewportEvent, { passive: true });
    window.addEventListener("orientationchange", updateAfterLayoutChange, { passive: true });
    window.addEventListener("focus", updateAfterForeground, { passive: true });
    document.addEventListener("visibilitychange", updateAfterForeground);
    window.visualViewport?.addEventListener("resize", updateForViewportEvent, { passive: true });
    window.visualViewport?.addEventListener("scroll", updateForViewportEvent, { passive: true });

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateForViewportEvent);
      window.removeEventListener("orientationchange", updateAfterLayoutChange);
      window.removeEventListener("focus", updateAfterForeground);
      document.removeEventListener("visibilitychange", updateAfterForeground);
      window.visualViewport?.removeEventListener("resize", updateForViewportEvent);
      window.visualViewport?.removeEventListener("scroll", updateForViewportEvent);
    };
  }, []);

  return (
  <style>{`
    *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
    :root{--cc-app-height:100dvh;--cc-app-width:100vw;--cc-keyboard-overlap:0px}
    html,body,#root{width:100%;min-width:0;height:100vh;height:var(--cc-app-height);max-height:var(--cc-app-height);background:${appShellBackground};background-attachment:fixed;font-family:${T.font.sans};color:${T.text.primary};-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;overflow:hidden;-webkit-text-size-adjust:100%;text-size-adjust:100%;touch-action:manipulation}
    body{position:fixed;inset:0;overscroll-behavior:none}
    button,input,textarea,select{font:inherit;-webkit-text-size-adjust:100%;text-size-adjust:100%;scroll-margin-top:calc(var(--top-bar-h,48px) + env(safe-area-inset-top,0px) + 18px);scroll-margin-bottom:calc(var(--cc-keyboard-overlap,0px) + 96px)}
    summary::-webkit-details-marker{display:none}
    summary::marker{content:""}
    html[data-theme-switching="true"],html[data-theme-switching="true"] body{background:var(--cc-bg-base, ${T.bg.base}) !important}
    html[data-theme-switching="true"] *,html[data-theme-switching="true"] *::before,html[data-theme-switching="true"] *::after{
      transition:none !important;
      animation:none !important;
    }
    
    /* iOS 18 Typography & Form elements — minimum 44pt touch targets */
    input,textarea,select{
      font-family:${T.font.sans};background:${T.bg.elevated};
      border:1.5px solid ${T.border.default};color:${T.text.primary};
      border-radius:${T.radius.md}px;padding:14px 16px;font-size:16px;line-height:1.2;
      min-height:44px; /* HIG 44pt Touch Target */
      width:100%;outline:none;transition:border-color .18s ease,box-shadow .18s ease,background .18s ease;
      -webkit-appearance:none;-webkit-tap-highlight-color:transparent;
      box-shadow:${inputShadow};
    }
    input:focus,textarea:focus,select:focus{
      border-color:${T.border.focus};
      box-shadow:${inputFocusShadow};
      background:${T.bg.surface};
    }
    input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([data-align]),
    textarea:not([data-align]),
    select:not([data-align]){
      text-align:left !important;
      text-align-last:left;
    }
    input[data-align="center"],textarea[data-align="center"],select[data-align="center"]{
      text-align:center !important;
      text-align-last:center;
    }
    input[data-align="right"],textarea[data-align="right"],select[data-align="right"]{
      text-align:right !important;
      text-align-last:right;
    }
    input::placeholder,textarea::placeholder{color:${T.text.muted};font-weight:400}
    input[type="number"]{font-family:${T.font.mono};font-weight:600}
    textarea{resize:vertical;min-height:96px;line-height:1.5}
    input[type="number"]::-webkit-inner-spin-button,input[type="number"]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
    input[type="number"]{-moz-appearance:textfield}
    select{cursor:pointer}
    input[data-unstyled="true"],textarea[data-unstyled="true"],select[data-unstyled="true"]{
      background:transparent;
      border:none;
      border-radius:0;
      padding:0;
      min-height:0;
      box-shadow:none;
    }
    input[data-unstyled="true"]:focus,textarea[data-unstyled="true"]:focus,select[data-unstyled="true"]:focus{
      background:transparent;
      border:none;
      box-shadow:none;
    }
    input[data-unstyled="true"]:focus-visible,textarea[data-unstyled="true"]:focus-visible,select[data-unstyled="true"]:focus-visible{
      outline:none !important;
      box-shadow:none !important;
    }

    /* Keyframe animations */
    @keyframes shimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}
    @keyframes slideUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
    @keyframes slideUpMenu{from{opacity:0;transform:translate(-50%, 16px)}to{opacity:1;transform:translate(-50%, 0)}}
    @keyframes fadeIn{from{opacity:0}to{opacity:1}}
    @keyframes scaleIn{from{opacity:0;transform:scale(0.92)}to{opacity:1;transform:scale(1)}}
    @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
    @keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
    @keyframes progressFill{from{width:0%}}
    @keyframes scorePop{0%{opacity:0;transform:scale(0.85)}60%{opacity:1;transform:scale(1.05)}100%{opacity:1;transform:scale(1)}}
    @keyframes tabSlideIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
    /* fadeInUp ends at transform:none so a forwards-filling run does not
       retain a transform and pin a stacking context on the animated element.
       NOTE: Chrome still reports a retained identity matrix under
       fill-mode 'both'/'forwards', so wrappers around stacked/overlapping
       content (e.g. rows with action menus) must also use fill 'backwards'
       — see RenewalsTab's row wrapper (device QA, build 71). */
    @keyframes fadeInUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
    @keyframes tabFadeIn{from{opacity:0}to{opacity:1}}
    @keyframes settingsSlideIn{from{opacity:0;transform:translateX(50px)}to{opacity:1;transform:translateX(0)}}
    @keyframes settingsSlideOut{from{opacity:0;transform:translateX(-50px)}to{opacity:1;transform:translateX(0)}}
    @keyframes paneSlideFromRight{from{transform:translateX(100%);opacity:0.8}to{transform:translateX(0);opacity:1}}
    @keyframes paneSlideToRight{from{transform:translateX(0);opacity:1}to{transform:translateX(100%);opacity:0.6}}
    @keyframes modalSlideUp{from{transform:translateY(100%)}to{transform:translateY(0)}}
    @keyframes modalSlideDown{from{transform:translateY(0)}to{transform:translateY(100%);opacity:0}}
    @keyframes audit-btn-glow{0%,100%{box-shadow:0 6px 18px rgba(136,112,217,0.18)}50%{box-shadow:0 8px 22px rgba(136,112,217,0.24)}}
    @keyframes fadeSlideDown{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:translateY(0)}}

    /* ── Native iOS-style horizontal swipe transitions ── */
    /* REMOVED: tabSlideFromRight and tabSlideFromLeft are replaced by native scroll-snap */

    /* Native Apple Spring Physics (UISpringTimingParameters equivalent) */
    :root {
      --spring-soft: cubic-bezier(0.175, 0.885, 0.32, 1.15);
      --spring-stiff: cubic-bezier(0.25, 1, 0.5, 1);
      --spring-elastic: cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    .slide-up{animation:slideUp .5s var(--spring-elastic) both;will-change:transform,opacity;transform:translateZ(0);}
    .fade-in{animation:fadeIn .4s var(--spring-stiff) both;transform:translateZ(0);}
    .scale-in{animation:scaleIn .4s var(--spring-elastic) both;transform:translateZ(0);}
    .score-pop{animation:scorePop .6s var(--spring-elastic) .4s both;will-change:transform,opacity;transform:translateZ(0);}
    .shimmer-bg{background:linear-gradient(90deg,${T.bg.card} 30%,${T.bg.elevated} 50%,${T.bg.card} 70%);background-size:200% 100%;animation:shimmer 2.5s ease-in-out 1 forwards;transform:translateZ(0);}
    .spin{animation:spin .8s linear infinite;transform:translateZ(0);}
    .tab-transition{animation:tabSlideIn .35s var(--spring-elastic) both;will-change:transform,opacity;transform:translateZ(0);}
    /* REMOVED: .tab-slide-right and .tab-slide-left replaced by native scroll-snap */
    .slide-pane{animation:paneSlideFromRight .4s var(--spring-elastic) both;will-change:transform,opacity;transform:translateZ(0);}
    .slide-pane-dismiss{animation:paneSlideToRight .35s cubic-bezier(.4,0,1,1) both;will-change:transform,opacity;transform:translateZ(0);}
    .modal-pane{animation:modalSlideUp .45s var(--spring-elastic) both;will-change:transform;background:var(--bg-base);z-index:${T.zIndex.overlay};transform:translateZ(0);}
    .modal-pane-dismiss{animation:modalSlideDown .35s cubic-bezier(.4,0,1,1) both;will-change:transform,opacity;z-index:${T.zIndex.overlay};transform:translateZ(0);}
    
    /* ── Staggered Waterfall Transitions ── */
    /* Add this class to a parent to cascade its children's entrance */
    .stagger-container > * { opacity: 0; animation: slideUp 0.6s var(--spring-elastic) forwards; }
    .stagger-container > *:nth-child(1) { animation-delay: 0.05s; }
    .stagger-container > *:nth-child(2) { animation-delay: 0.10s; }
    .stagger-container > *:nth-child(3) { animation-delay: 0.15s; }
    .stagger-container > *:nth-child(4) { animation-delay: 0.20s; }
    .stagger-container > *:nth-child(5) { animation-delay: 0.25s; }
    .stagger-container > *:nth-child(6) { animation-delay: 0.30s; }
    .stagger-container > *:nth-child(7) { animation-delay: 0.35s; }
    .stagger-container > *:nth-child(8) { animation-delay: 0.40s; }
    .stagger-container > *:nth-child(n+9) { animation-delay: 0.45s; }
    /* Interactive swipe-back/down: disable CSS animation while user is dragging */
    .swipe-back-pane, .swipe-down-pane{will-change:transform;transition:none !important;animation:none !important;transform:translateZ(0);}
    html[data-gesture-nav="active"] .swipe-back-pane,
    html[data-gesture-nav="active"] .swipe-down-pane{
      backface-visibility:hidden;
      transform:translateZ(0);
    }
    html[data-gesture-nav="active"] .swipe-back-pane *,
    html[data-gesture-nav="active"] .swipe-down-pane *{
      transition:none !important;
      animation-play-state:paused !important;
      caret-color:transparent;
    }
    html[data-gesture-nav="active"] .gesture-glass,
    html[data-gesture-nav="active"] .gesture-glass-soft{
      backdrop-filter:none !important;
      -webkit-backdrop-filter:none !important;
    }
    html[data-gesture-nav="active"] .gesture-shadow-heavy{
      box-shadow:none !important;
      filter:none !important;
    }
    html[data-gesture-nav="active"] .gesture-shadow-soft{
      box-shadow:none !important;
    }
    html[data-gesture-nav="active"] .gesture-blur{
      filter:none !important;
    }
    html[data-gesture-nav="active"] [style*="backdrop-filter"]{
      backdrop-filter:none !important;
      -webkit-backdrop-filter:none !important;
    }
    html[data-gesture-nav="active"] [style*="box-shadow"]{
      box-shadow:none !important;
    }
    html[data-gesture-nav="active"] [style*="filter: blur"]{
      filter:none !important;
    }

    /* Top 0.00001% Micro-Animations & Haptic Press States */
    .hover-card {
      transition: border-color .24s ease, box-shadow .24s ease, transform .24s ease !important;
      will-change: transform, box-shadow;
    }
    @media (hover:hover) and (pointer:fine){
      .hover-card:hover {
        transform: translateY(-1px) translateZ(0) !important;
        box-shadow: 0 14px 26px rgba(0,0,0,0.22), 0 4px 10px rgba(0,0,0,0.12) !important;
        border-color: ${T.border.default} !important;
      z-index: ${T.zIndex.dropdown / 10};
      }
    }
    .hover-card:active {
      transform: translateY(1px) scale(0.992) translateZ(0) !important;
      box-shadow: 0 2px 8px rgba(0,0,0,0.24) !important;
      transition: transform 0.15s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.15s ease !important;
    }
    
    .hover-btn {
      transition: transform .2s ease, box-shadow .2s ease, filter .2s ease, opacity .2s ease !important;
      will-change: transform, filter;
    }
    .hover-btn:not(:disabled):hover {
      filter: brightness(1.03);
      transform: translateY(-1px) translateZ(0) !important;
    }
    .hover-btn:not(:disabled):active {
      transform: translateY(1px) scale(0.99) translateZ(0) !important;
      filter: brightness(0.98);
      opacity: 0.92;
      transition: transform 0.1s cubic-bezier(0.4, 0, 0.2, 1), filter 0.1s ease, opacity 0.1s ease !important;
    }

    /* Smooth section collapse/expand */
    .collapse-section{
      overflow:hidden;
      transition:max-height .35s cubic-bezier(0.16, 1, 0.3, 1), opacity .25s ease;
    }
    .collapse-section[data-collapsed="true"]{
      max-height:0 !important;
      opacity:0;
      pointer-events:none;
    }
    .collapse-section[data-collapsed="false"]{
      max-height:5000px;
      opacity:1;
    }

    /* Animated chevron for expand/collapse */
    .chevron-animated{
      transition:transform .3s var(--spring-stiff);
    }
    .chevron-animated[data-open="true"]{
      transform:rotate(180deg);
    }
    
    /* Scroll area */
    .scroll-area{overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;scrollbar-width:none;overscroll-behavior:contain}
    .scroll-area::-webkit-scrollbar{display:none}

    /* ── Gesture-driven horizontal tab track ── */
    .snap-container {
      position: relative;
      display:flex;
      flex-direction:column;
      min-height:0;
      overflow: hidden;
      overscroll-behavior-x: none;
    }
    .snap-container::-webkit-scrollbar {
      display: none;
    }
    .snap-track {
      display: flex;
      flex-direction: row;
      height: 100%;
      min-height: 0;
      will-change: transform;
    }
    .snap-page {
      flex: 0 0 var(--snap-pane-w, 100%);
      width: var(--snap-pane-w, 100%);
      height: 100%;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow-y: auto;
      overflow-x: hidden;
      -webkit-overflow-scrolling: touch;
      position: relative;
    }

    /* Safe-area aware padding for scroll bodies */
    :root{--top-bar-h:48px;--page-bottom-padding:clamp(16px,2vh,24px)}
    .safe-scroll-body{
      padding-bottom:max(var(--page-bottom-clearance, var(--page-bottom-padding)), env(safe-area-inset-bottom, 0px));
      scroll-padding-top:calc(var(--top-bar-h,48px) + env(safe-area-inset-top,0px) + 16px);
      scroll-padding-bottom:max(var(--page-bottom-clearance, var(--page-bottom-padding)), calc(var(--cc-keyboard-overlap,0px) + 24px));
    }
    html[data-keyboard-open] .safe-scroll-body{
      padding-bottom:max(var(--page-bottom-clearance, var(--page-bottom-padding)), calc(var(--cc-keyboard-overlap,0px) + 28px));
    }
    .safe-pane{
      padding-top:calc(var(--top-bar-h,0px) + env(safe-area-inset-top,0px));
    }
    .safe-pane-noheader{
      padding-top:env(safe-area-inset-top,0px);
    }
    .page-body{
      padding-inline:clamp(${T.spacing.md + 2}px,3.6vw,${T.spacing.xl}px);
      padding-top:clamp(${T.spacing.sm + 2}px,1.8vh,${T.spacing.lg}px);
      padding-bottom:var(--page-bottom-clearance, var(--page-bottom-padding));
    }

    /* Button resets & Accessibility 44pt min target */
    button{
      -webkit-tap-highlight-color:transparent;font-family:${T.font.sans};touch-action:manipulation;
      user-select:none;
      cursor:pointer;
      min-height: 44px; /* Strict HIG Compliance */
      min-width: 44px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    button:disabled{cursor:not-allowed}
    a,[role="button"],.hover-card {
      touch-action:manipulation;
    }

    /* Safe area helpers */
    @supports(padding:max(0px)){
      .safe-bottom{padding-bottom:max(var(--page-bottom-clearance, var(--page-bottom-padding)),env(safe-area-inset-bottom))}
    }
    @media screen and (max-width:480px){input,textarea,select{font-size:16px!important}}
    @media (prefers-reduced-motion: reduce){
      *,*::before,*::after{animation-duration:0.001ms!important;animation-iteration-count:1!important;transition-duration:0.001ms!important;scroll-behavior:auto!important}
    }

    /* ── Native shell viewport: prevent double-tap zoom from trapping the app chrome ── */
    html{touch-action:manipulation;-ms-touch-action:manipulation}
    *{-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none}
    input,textarea,select,[contenteditable]{-webkit-user-select:text;user-select:text}

    /* ── WCAG 2.4.7: Focus Visible — high-contrast keyboard focus ring ── */
    :focus-visible:not(input):not(textarea):not(select){
      outline:${T.focusRing.width}px solid ${T.accent.primary};
      outline-offset:${T.focusRing.offset}px;
    }
    input:focus-visible,textarea:focus-visible,select:focus-visible{
      outline:none;
    }
    /* Remove focus ring for mouse/touch (only :focus-visible above applies for keyboard) */
    :focus:not(:focus-visible){outline:none;}

    /* ── Focused input state ── */
    input:focus,textarea:focus,select:focus{
      border-color:${T.border.focus} !important;
      box-shadow:0 0 0 2px ${T.accent.primaryDim}, 0 8px 16px rgba(0,0,0,0.08) !important;
      transition:border-color .18s ease, box-shadow .18s ease !important;
    }

    /* ── Card Press Feedback (for tappable cards) ── */
    .card-press{
      transition:transform .3s var(--spring-elastic), box-shadow .3s ease !important;
      cursor:pointer;
      will-change: transform;
    }
    .card-press:active{
      transform:scale(0.95) translateZ(0) !important;
      box-shadow:0 2px 8px rgba(0,0,0,0.5) !important;
      transition:transform .1s cubic-bezier(0.4,0,0.2,1), box-shadow .1s ease !important;
    }

    /* ── Landscape mode: constrain to a centered 520px pillar ── */
    @media (orientation:landscape) and (max-height:600px){
      #root{
        max-width:520px;
        margin-left:auto;
        margin-right:auto;
        border-left:1px solid rgba(255,255,255,0.04);
        border-right:1px solid rgba(255,255,255,0.04);
      }
    }

    /* ── Keyboard-aware scrolling: let the environment variable shift content ── */
    @supports (padding-bottom: env(keyboard-inset-height, 0px)){
      .safe-scroll-body{
        padding-bottom:max(var(--page-bottom-clearance, var(--page-bottom-padding)), env(keyboard-inset-height,0px), calc(var(--cc-keyboard-overlap,0px) + 28px));
      }
    }
  `}</style>
  );
};

export const Card = ({ children, style, animate, delay = 0, onClick, variant = "default", className = "" }: CardProps) => {
  const variants = {
    default: {
      background: T.bg.card,
      border: `1px solid ${T.border.default}`,
      boxShadow: T.shadow.card,
    },
    elevated: {
      background: T.bg.elevated,
      border: `1px solid ${T.border.default}`,
      boxShadow: T.shadow.elevated,
    },
    glass: {
      background: T.bg.glass,
      border: `1px solid ${T.border.default}`,
      backdropFilter: "blur(20px) saturate(1.08)",
      WebkitBackdropFilter: "blur(20px) saturate(1.08)",
      boxShadow: T.shadow.card,
    },
    accent: {
      background: T.bg.card,
      border: `1px solid ${T.accent.primarySoft}`,
      boxShadow: T.shadow.card,
    },
  };
  const v = variants[variant] || variants.default;

  return (
    <div
      onClick={e => {
        if (onClick) {
          onClick(e);
        }
      }}
      onKeyDown={
        onClick
          ? e => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onClick(e);
            }
          }
          : undefined
      }
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={`${animate ? "slide-up " : ""}${onClick ? "hover-card " : ""}${className}`.trim()}
      style={{
        ...v,
        borderRadius: T.radius.lg,
        padding: "clamp(15px, 2.4vw, 18px)",
        marginBottom: T.spacing.md,
        ...style,
        ...(onClick ? { cursor: "pointer", position: "relative" } : {}),
        ...(animate ? { animationDelay: `${delay}ms` } : {}),
      }}
    >
      {children}
    </div>
  );
};

export const Label = ({ children, style }: LabelProps) => (
  <label
    style={{
      display: "block",
      fontSize: 10,
      fontWeight: 800,
      color: T.text.secondary,
      textTransform: "uppercase",
      letterSpacing: "0.14em",
      marginBottom: T.spacing.sm,
      fontFamily: T.font.mono,
      ...style,
    }}
  >
    {children}
  </label>
);

// Unified ErrorBoundary — delegates to standalone module with error telemetry (reportError)
  export { default as ErrorBoundary } from "./ErrorBoundary.js";

export const Badge = ({ variant = "gray", children, style, size = "md" }: BadgeProps) => {
  const m = {
    green: { bg: T.status.greenDim, c: T.status.green },
    amber: { bg: T.status.amberDim, c: T.status.amber },
    red: { bg: T.status.redDim, c: T.status.red },
    blue: { bg: T.status.blueDim, c: T.status.blue },
    purple: { bg: T.status.purpleDim, c: T.status.purple },
    gray: { bg: "rgba(110,118,129,0.08)", c: T.text.secondary },
    teal: { bg: T.accent.tealDim, c: T.accent.teal },
    gold: { bg: T.accent.copperDim, c: T.accent.copper },
    outline: { bg: "transparent", c: T.text.secondary },
    success: { bg: T.status.greenDim, c: T.status.green },
  };
  const s = m[variant] || m.gray;
  const padding = size === "sm" ? "1px 6px" : size === "lg" ? "3px 9px" : "2px 8px";
  const fontSize = size === "sm" ? 8.5 : size === "lg" ? 10.5 : 9.5;
  const minHeight = size === "sm" ? 18 : size === "lg" ? 24 : 21;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: T.spacing.xs - 1,
        minHeight,
        padding,
        borderRadius: 999,
        fontSize,
        fontWeight: 700,
        background: variant === "outline" ? "transparent" : s.bg,
        color: s.c,
        fontFamily: T.font.mono,
        letterSpacing: "0.04em",
        lineHeight: 1,
        textTransform: "uppercase",
        whiteSpace: "nowrap",
        border: `1px solid ${s.c}18`,
        ...style,
      }}
    >
      {children}
    </span>
  );
};

export const NoticeBanner = ({ tone = "info", title, message, action, compact = false, style }: NoticeBannerProps) => {
  const palette = {
    info: { border: T.accent.primarySoft, bg: T.accent.primaryDim, accent: T.accent.primary },
    success: { border: `${T.status.green}35`, bg: T.status.greenDim, accent: T.status.green },
    warning: { border: `${T.status.amber}35`, bg: T.status.amberDim, accent: T.status.amber },
    error: { border: `${T.status.red}35`, bg: T.status.redDim, accent: T.status.red },
  }[tone];

  return (
    <div
      style={{
        padding: compact ? `${T.spacing.sm + 2}px ${T.spacing.md}px` : `${T.spacing.md}px ${T.spacing.md + 2}px`,
        borderRadius: T.radius.md,
        border: `1px solid ${palette.border}`,
        background: `linear-gradient(180deg, ${palette.bg}, ${T.bg.card})`,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.04)`,
        ...style,
      }}
    >
      <div style={{ display: "flex", alignItems: action ? "flex-start" : "center", justifyContent: "space-between", gap: T.spacing.md }}>
        <div style={{ minWidth: 0 }}>
          {title ? (
            <div
              style={{
                fontSize: compact ? T.type.xs.fontSize : T.type.sm.fontSize,
                fontWeight: 800,
                color: palette.accent,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
                marginBottom: message ? T.spacing.xs : 0,
                fontFamily: T.font.mono,
              }}
            >
              {title}
            </div>
          ) : null}
          {message ? (
            <div style={{ fontSize: compact ? T.type.xs.fontSize : T.type.sm.fontSize, lineHeight: 1.55, color: T.text.secondary }}>
              {message}
            </div>
          ) : null}
        </div>
        {action ? <div style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>{action}</div> : null}
      </div>
    </div>
  );
};

export const ListSection = ({ children, style }: ListSectionProps) => (
  <div
    style={{
      background: `linear-gradient(180deg, ${T.bg.card}, ${T.bg.elevated})`,
      borderRadius: T.radius.xl,
      border: `1px solid ${T.border.subtle}`,
      boxShadow: `inset 0 1px 0 rgba(255,255,255,0.04), ${T.shadow.card}`,
      overflow: "hidden",
      ...style,
    }}
  >
    {children}
  </div>
);

export const ListRow = ({ icon, title, description, value, action, onClick, style, isLast = false }: ListRowProps) => {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const content = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: T.spacing.md + 2, minWidth: 0, flex: 1 }}>
        {icon ? <div style={{ flexShrink: 0 }}>{icon}</div> : null}
        <div style={{ minWidth: 0, flex: 1 }}>
          {title ? <div style={{ fontSize: T.type.base.fontSize, fontWeight: 750, color: T.text.primary, lineHeight: 1.25 }}>{title}</div> : null}
          {description ? (
            <div style={{ fontSize: T.type.xs.fontSize, color: T.text.secondary, lineHeight: T.type.base.lineHeight, marginTop: title ? T.spacing.xs - 1 : 0 }}>
              {description}
            </div>
          ) : null}
        </div>
      </div>
      {value ? (
        <div style={{ flexShrink: 0, fontSize: T.type.sm.fontSize, fontWeight: 700, color: T.text.secondary, fontFamily: T.font.mono }}>
          {value}
        </div>
      ) : null}
      {action ? <div style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>{action}</div> : null}
    </>
  );

  const rowStyle: CSSProperties = {
    width: "100%",
    minHeight: T.buttonHeight.md + T.spacing.xl,
    padding: `${T.spacing.md + 2}px ${T.spacing.lg}px`,
    display: "flex",
    alignItems: "center",
    gap: T.spacing.md,
    justifyContent: "space-between",
    background: hovered && onClick ? T.bg.hover : "transparent",
    border: "none",
    borderBottom: isLast ? "none" : `1px solid ${T.border.subtle}`,
    textAlign: "left",
    cursor: onClick ? "pointer" : "default",
    transform: pressed ? "translateY(1px)" : hovered && onClick ? "translateY(-1px)" : "translateY(0)",
    boxShadow: hovered && onClick ? T.shadow.sm : "none",
    transition: `transform ${T.motion.baseMs}ms ${T.motion.easeOut}, background ${T.motion.baseMs}ms ${T.motion.easeOut}, box-shadow ${T.motion.baseMs}ms ${T.motion.easeOut}`,
    // Keyboard-only focus ring via global :focus-visible (no mouse-click outline).
    ...style,
  };

  if (onClick) {
    return (
      <button
        type="button"
        className="settings-row hover-btn"
        onClick={onClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          setHovered(false);
          setPressed(false);
        }}
        onMouseDown={() => setPressed(true)}
        onMouseUp={() => setPressed(false)}
        onBlur={() => {
          setPressed(false);
        }}
        data-row-interaction="true"
        style={rowStyle}
      >
        {content}
      </button>
    );
  }
  return <div style={rowStyle}>{content}</div>;
};

export const ProgressBar = ({ progress = 0, color = T.accent.primary, style }) => (
  <div style={{ height: 6, background: T.bg.surface, borderRadius: 3, overflow: "hidden", ...style }}>
    <div
      style={{
        height: "100%",
        width: `${Math.min(Math.max(progress, 0), 100)}%`,
        background: color,
        borderRadius: 3,
        transition: "width 1s cubic-bezier(0.16, 1, 0.3, 1), background 0.5s ease",
      }}
    />
  </div>
);

export const Skeleton = ({ width = "100%", height = 24, borderRadius = 8, style, isCircle = false }: SkeletonProps) => (
  <div
    style={{
      width,
      height,
      borderRadius: isCircle ? "50%" : borderRadius,
      background: `linear-gradient(90deg, ${T.bg.elevated} 25%, ${T.border.default} 50%, ${T.bg.elevated} 75%)`,
      backgroundSize: "200% 100%",
      animation: "shimmer 1.5s infinite linear",
      opacity: 0.6,
      ...style,
    }}
  />
);

export const InlineTooltip = ({ term, children }: InlineTooltipProps) => {
  const descriptions: Record<string, string> = {
    Floor: "The minimum amount Catalyst protects in checking. Weekly spending and upcoming checking-funded bills are accounted for separately.",
    Available: "Cash Catalyst can consider after protecting your checking floor and accounting for weekly spending and upcoming bills.",
    "Available Capital": "Cash available for a recommendation after the checking floor, weekly spending, and upcoming bills are accounted for.",
    "Promo sprint":
      "Accelerated payoff of a 0% APR card right before the promo period ends to avoid deferred interest.",
    "Sinking fund": "Money incrementally saved for a known future expense.",
    "Emergency reserve": "Your liquid safety net, usually kept in a High-Yield Savings Account (HYSA).",
  };
  const [show, setShow] = React.useState(false);
  const text = term ? (descriptions[term] || term) : "";
  const tooltipId = `tooltip-${(term || "").replace(/\s+/g, "-").toLowerCase()}`;

  return (
    <span
      className="inline-tooltip-wrapper"
      tabIndex={0}
      role="button"
      aria-describedby={show ? tooltipId : undefined}
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
      onFocus={() => setShow(true)}
      onBlur={() => setShow(false)}
      onKeyDown={e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          setShow(!show);
        }
        if (e.key === "Escape") setShow(false);
      }}
      onClick={e => {
        e.stopPropagation();
        setShow(!show);
      }}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        cursor: "help",
        borderBottom: `1px dotted ${T.text.secondary}`,
        color: "inherit",
        zIndex: show ? 50 : 1,
      }}
    >
      {children || term}
      {show && (
        <span
          id={tooltipId}
          role="tooltip"
          className="fade-in"
          style={{
            position: "absolute",
            bottom: "100%",
            left: "50%",
            transform: "translateX(-50%)",
            marginBottom: 8,
            padding: "8px 12px",
            background: T.bg.elevated,
            color: T.text.secondary,
            fontSize: 11,
            fontWeight: 500,
            fontFamily: T.font.sans,
            lineHeight: 1.4,
            borderRadius: 8,
            border: `1px solid ${T.border.default}`,
            boxShadow: T.shadow.elevated,
            width: "max-content",
            maxWidth: 260,
            zIndex: 100,
            textAlign: "center",
            pointerEvents: "none",
          }}
        >
          {text}
          <svg
            style={{ position: "absolute", bottom: -5, left: "50%", transform: "translateX(-50%)" }}
            width="10"
            height="5"
            viewBox="0 0 10 5"
            fill="none"
          >
            <path d="M0 0L5 5L10 0H0Z" fill={T.bg.elevated} />
            <path d="M0 0L5 5L10 0" stroke={T.border.default} />
          </svg>
        </span>
      )}
    </span>
  );
}

  export { ViewToggle } from "./uiComponents.js";

export function FormGroup({ children, label, style }: FormGroupProps) {
  return (
    <div style={{ marginBottom: 14, ...style }}>
      {label && (
        <div style={{
          fontSize: 11,
          fontWeight: 800,
          color: T.text.secondary,
          textTransform: "uppercase",
          letterSpacing: "0.08em",
          marginBottom: 6,
          paddingLeft: 6,
          fontFamily: T.font.sans,
        }}>
          {label}
        </div>
      )}
      <div style={{
        background: "transparent",
        borderRadius: 0,
        border: "none",
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        overflow: "visible",
      }}>
        {children}
      </div>
    </div>
  );
}

export function FormRow({ icon: Icon, label, children, isLast = false, onClick, style }: FormRowProps) {
  const inner = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, maxWidth: "40%" }}>
        {Icon && (
          <div style={{
            width: 28, height: 28, borderRadius: 8,
            background: `linear-gradient(135deg, ${T.accent.primaryDim}, ${T.accent.primary}10)`,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <Icon size={14} color={T.accent.primary} strokeWidth={2.5} />
          </div>
        )}
        <span style={{ fontSize: 13, fontWeight: 600, color: T.text.primary, fontFamily: T.font.sans, lineHeight: 1.2 }}>
          {label}
        </span>
      </div>
      <div style={{ flex: 1, display: "flex", justifyContent: "flex-end", alignItems: "center", minWidth: 0 }}>
        {children}
      </div>
    </>
  );

  const rowStyle: CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    padding: "14px 24px",
    minHeight: 54,
    borderBottom: isLast ? "none" : `1px solid ${T.border.subtle}`,
    background: "transparent",
    width: "100%",
    borderTop: "none", borderLeft: "none", borderRight: "none",
    textAlign: "left",
    cursor: onClick ? "pointer" : "default",
    ...style
  };

  if (onClick) {
    return (
      <button type="button" className="hover-btn" onClick={onClick} style={rowStyle}>
        {inner}
      </button>
    );
  }

  return <div style={rowStyle}>{inner}</div>;
};
