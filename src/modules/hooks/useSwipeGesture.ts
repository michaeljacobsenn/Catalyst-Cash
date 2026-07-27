import { useDrag } from "@use-gesture/react";
import { animate,useMotionValue,useMotionValueEvent,useReducedMotion,useTransform,type MotionValue } from "framer-motion";
import { useCallback,useEffect,useLayoutEffect,useMemo,useRef } from "react";
import { clamp } from "../mathHelpers.js";

type SwipeAxis = "x" | "y";

export interface SwipeGestureHandlers {
  paneRef: React.RefObject<HTMLDivElement | null>;
  bind: ReturnType<typeof useDrag>;
  axis: SwipeAxis;
  edgeOnly: boolean;
  edgeSize: number;
  motionValue: MotionValue<number>;
  motionStyle: {
    transform: MotionValue<string>;
  };
  progress: MotionValue<number>;
  underlayStyle?: {
    transform: MotionValue<string>;
    opacity: MotionValue<number>;
  };
  backdropStyle: {
    opacity: MotionValue<number>;
  };
  edgeShadowStyle?: {
    opacity: MotionValue<number>;
  };
  dismiss: () => void;
}

interface InteractiveSwipeOptions {
  axis: SwipeAxis;
  onDismiss: () => void;
  edgeOnly?: boolean;
  edgeSize?: number;
  enabled?: boolean;
  applyBaseParallax?: boolean;
}

const SNAP_SPRING = {
  type: "spring" as const,
  stiffness: 540,
  damping: 42,
  mass: 0.92,
};
const DISMISS_SPRING = {
  type: "spring" as const,
  stiffness: 460,
  damping: 34,
  mass: 0.9,
};
const DISMISS_THRESHOLD = 0.3;
const VELOCITY_THRESHOLD = 0.55;
const RELEASE_PROJECTION_MS = 180;
const RUBBER_BAND_LIMIT = 28;
const EDGE_SIZE_DEFAULT = 36;

const easeOutCubic = (value: number) => 1 - Math.pow(1 - clamp(value), 3);

function rubberBand(value: number, min: number, max: number) {
  if (value < min) return min - Math.min(RUBBER_BAND_LIMIT, (min - value) * 0.18);
  if (value > max) return max + Math.min(RUBBER_BAND_LIMIT, (value - max) * 0.12);
  return value;
}

function setGesturePerformanceMode(active: boolean) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (active) {
    root.setAttribute("data-gesture-nav", "active");
    return;
  }
  root.removeAttribute("data-gesture-nav");
}

function getViewportSize(axis: SwipeAxis, pane: HTMLDivElement | null): number {
  if (typeof window === "undefined") return 0;
  if (axis === "x") return pane?.clientWidth || window.innerWidth || 0;
  return pane?.clientHeight || window.innerHeight || 0;
}

function applyUnderlyingParallax(axis: SwipeAxis, progress: number) {
  const mainContent = document.getElementById("main-content");
  if (!mainContent) return;

  const eased = easeOutCubic(progress);
  const scale = axis === "x"
    ? 0.962 + eased * 0.038
    : 0.982 + eased * 0.018;
  const opacity = axis === "x"
    ? 0.84 + eased * 0.16
    : 0.88 + eased * 0.12;
  const translateX = axis === "x" ? -24 + eased * 24 : 0;
  const translateY = axis === "y" ? 16 - eased * 16 : 0;

  mainContent.style.transition = "none";
  mainContent.style.transformOrigin = "center center";
  mainContent.style.transform = `translate3d(${translateX.toFixed(2)}px, ${translateY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
  mainContent.style.opacity = opacity.toFixed(4);
}

function resetUnderlyingParallax() {
  const mainContent = document.getElementById("main-content");
  if (!mainContent) return;
  mainContent.style.transition = "";
  mainContent.style.transformOrigin = "";
  mainContent.style.transform = "";
  mainContent.style.opacity = "";
}

function useInteractiveSwipe({
  axis,
  onDismiss,
  edgeOnly = false,
  edgeSize = EDGE_SIZE_DEFAULT,
  enabled = true,
  applyBaseParallax = true,
}: InteractiveSwipeOptions): SwipeGestureHandlers {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const motion = useMotionValue(0);
  const reduceMotion = useReducedMotion();
  const dismissingRef = useRef(false);
  const gestureOriginRef = useRef(0);
  const animationRef = useRef<ReturnType<typeof animate> | null>(null);
  const parallaxActiveRef = useRef(false);
  const gesturePerformanceModeRef = useRef(false);
  // Increment each time we stop an animation so stale onComplete callbacks
  // from the *previous* animation are ignored.
  const animationGenRef = useRef(0);

  const progress = useTransform(motion, (latest) => {
    const size = Math.max(getViewportSize(axis, paneRef.current), 1);
    return clamp(latest / size);
  });

  const backdropOpacity = useTransform(progress, (latest) => {
    if (axis === "x") return 0.12 * (1 - latest);
    return 1 - latest * 0.9;
  });

  const paneTransform = useTransform(motion, (latest) =>
    axis === "x"
      ? `translate3d(${latest.toFixed(2)}px, 0, 0)`
      : `translate3d(0, ${latest.toFixed(2)}px, 0)`
  );
  const underlayTransform = useTransform(progress, (latest) => {
    const eased = easeOutCubic(latest);
    const x = -22 + eased * 22;
    const scale = 0.976 + eased * 0.024;
    return `translate3d(${x.toFixed(2)}px, 0, 0) scale(${scale.toFixed(4)})`;
  });
  const underlayOpacity = useTransform(progress, (latest) => 0.88 + easeOutCubic(latest) * 0.12);
  const edgeShadowOpacity = useTransform(progress, (latest) => 0.22 * (1 - easeOutCubic(latest)));

  useMotionValueEvent(progress, "change", (latest) => {
    const shouldUseGestureMode = enabled && latest > 0.001;
    if (gesturePerformanceModeRef.current !== shouldUseGestureMode) {
      gesturePerformanceModeRef.current = shouldUseGestureMode;
      setGesturePerformanceMode(shouldUseGestureMode);
    }
    if (!enabled || reduceMotion || !applyBaseParallax || latest <= 0.001) {
      if (parallaxActiveRef.current) {
        parallaxActiveRef.current = false;
        resetUnderlyingParallax();
      }
      return;
    }
    parallaxActiveRef.current = true;
    applyUnderlyingParallax(axis, latest);
  });

  const completeDismiss = useCallback(() => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    onDismiss();
    // Reset dismissingRef after a tick so the next gesture on re-mount is clean
    Promise.resolve().then(() => { dismissingRef.current = false; });
  }, [onDismiss]);

  const resetGestureState = useCallback(() => {
    if (gesturePerformanceModeRef.current) {
      gesturePerformanceModeRef.current = false;
      setGesturePerformanceMode(false);
    }
    if (parallaxActiveRef.current) {
      parallaxActiveRef.current = false;
      resetUnderlyingParallax();
    }
    gestureOriginRef.current = 0;
    motion.set(0);
  }, [motion]);

  const clearGestureRuntimeState = useCallback(() => {
    if (gesturePerformanceModeRef.current) {
      gesturePerformanceModeRef.current = false;
      setGesturePerformanceMode(false);
    }
    if (parallaxActiveRef.current) {
      parallaxActiveRef.current = false;
      resetUnderlyingParallax();
    }
  }, []);

  const animateTo = useCallback(
    (target: number, velocity = 0, onComplete?: () => void) => {
      animationRef.current?.stop();
      const gen = ++animationGenRef.current;
      if (reduceMotion) {
        motion.set(target === 0 ? 0 : target);
        if (target === 0) resetGestureState();
        queueMicrotask(() => {
          if (animationGenRef.current === gen) onComplete?.();
        });
        return null;
      }
      animationRef.current = animate(motion, target, {
        ...(target === 0 ? SNAP_SPRING : DISMISS_SPRING),
        velocity,
        onComplete: () => {
          // Ignore callbacks from animations that were stopped mid-flight
          if (animationGenRef.current !== gen) return;
          if (target === 0) {
            resetGestureState();
          }
          onComplete?.();
        },
      });
      return animationRef.current;
    },
    [motion, reduceMotion, resetGestureState],
  );

  const bind = useDrag(
    ({ first, down, movement: [mx, my], velocity: [vx, vy], direction: [dx, dy], cancel }) => {
      if (!enabled) { cancel?.(); return; }
      if (dismissingRef.current) { cancel?.(); return; }

      const size = getViewportSize(axis, paneRef.current);
      if (!size) { cancel?.(); return; }

      if (first) {
        // Continue from the live presentation value when a spring is re-grabbed.
        // Resetting to zero here creates a visible jump and breaks direct manipulation.
        animationRef.current?.stop();
        ++animationGenRef.current;
        const liveValue = motion.get();
        gestureOriginRef.current = Number.isFinite(liveValue) ? liveValue : 0;
      }

      const movement = axis === "x" ? mx : my;
      const vel = axis === "x" ? vx : vy;
      const dir = axis === "x" ? dx : dy;
      const maxTravel = size + Math.min(64, size * 0.12);
      const raw = gestureOriginRef.current + movement;
      const val = rubberBand(raw, 0, maxTravel);

      if (down) {
        motion.set(val);
        return;
      }

      // Project the release briefly so a decisive flick can complete while a
      // hesitant drag returns. Framer Motion expects velocity in units/second.
      const directedVelocity = dir * vel;
      const projected = val + directedVelocity * RELEASE_PROJECTION_MS;
      const shouldDismiss =
        projected >= size * DISMISS_THRESHOLD ||
        (dir > 0 && vel >= VELOCITY_THRESHOLD);

      if (shouldDismiss) {
        animateTo(size + Math.min(64, size * 0.12), directedVelocity * 1000, completeDismiss);
      } else {
        animateTo(0, directedVelocity * 1000);
      }
    },
    {
      // axis MUST be set — use-gesture applies touch-action:none on the target
      // so iOS doesn't steal touches for its native scroll recognizer.
      axis,
      filterTaps: true,
      preventScroll: true, // Crucial: prevents iOS from stealing touch for vertical scroll if finger wiggles
      threshold: 2,
      rubberband: false,
      pointer: { touch: true },
    },
  );

  const dismiss = useCallback(() => {
    if (!enabled) return;
    if (dismissingRef.current) return;
    const size = getViewportSize(axis, paneRef.current);
    if (!size) {
      completeDismiss();
      return;
    }
    animateTo(size + Math.min(64, size * 0.12), 0, completeDismiss);
  }, [animateTo, axis, completeDismiss, enabled]);

  // When becoming ACTIVE: ensure clean starting state (motion at 0, refs clear).
  // When becoming INACTIVE: only stop the animation — do NOT call motion.set(0).
  // Calling motion.set(0) on enabled→false races with hiding the keep-alive pane,
  // causing a 1-frame snap-back flash during dismiss.
  useLayoutEffect(() => {
    if (!enabled) {
      animationRef.current?.stop();
      clearGestureRuntimeState();
      return;
    }
    // Keep-alive panes preserve their dismissed off-screen motion value while
    // hidden. Reset before paint when they become active again so a second
    // consecutive back-swipe cannot begin with a one-frame stale transform.
    dismissingRef.current = false;
    animationRef.current?.stop();
    resetGestureState();
  }, [clearGestureRuntimeState, enabled, resetGestureState]);

  // Cleanup animation on unmount (handles non-keep-alive unmount case)
  useEffect(() => {
    return () => {
      animationRef.current?.stop();
      dismissingRef.current = false;
      clearGestureRuntimeState();
    };
  }, [clearGestureRuntimeState]);

  const motionStyle = useMemo(
    () => ({ transform: paneTransform }),
    [paneTransform],
  );

  return {
    paneRef,
    bind,
    axis,
    edgeOnly,
    edgeSize,
    motionValue: motion,
    motionStyle,
    progress,
    backdropStyle: { opacity: backdropOpacity },
    dismiss,
    ...(axis === "x" ? {
      underlayStyle: { transform: underlayTransform, opacity: underlayOpacity },
      edgeShadowStyle: { opacity: edgeShadowOpacity },
    } : {}),
  } as SwipeGestureHandlers;
}

export function useSwipeBack(
  onDismiss: () => void,
  enabled = true,
  options?: { applyBaseParallax?: boolean },
): SwipeGestureHandlers {
  return useInteractiveSwipe({
    axis: "x",
    onDismiss,
    edgeOnly: true,
    enabled,
    applyBaseParallax: options?.applyBaseParallax ?? false,
  });
}

export function useSwipeDown(onDismiss: () => void, enabled = true): SwipeGestureHandlers {
  return useInteractiveSwipe({ axis: "y", onDismiss, enabled });
}
