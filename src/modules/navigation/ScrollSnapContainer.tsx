  import { useReducedMotion } from "framer-motion";
  import { useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode } from "react";
  import type { AppTab } from "../contexts/NavigationContext.js";

interface ScrollSnapContainerProps {
  ready: boolean;
  onboardingComplete: boolean;
  tab: AppTab;
  syncTab: (newTab: AppTab) => void;
  SWIPE_TAB_ORDER: readonly AppTab[];
  hidden: boolean;
  children?: ReactNode;
}
export default function ScrollSnapContainer({
  ready,
  tab,
  syncTab,
  SWIPE_TAB_ORDER,
  hidden,
  children,
}: ScrollSnapContainerProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  const prefersReducedMotion = useReducedMotion();

  const getTabIndex = (targetTab: AppTab) => {
    const index = SWIPE_TAB_ORDER.indexOf(targetTab);
    return index === -1 ? 0 : index;
  };
  const activeIndex = getTabIndex(tab);
  const fallbackPanePercent = 100 / Math.max(SWIPE_TAB_ORDER.length, 1);
  const trackTransform = paneWidth
    ? `translate3d(${-activeIndex * paneWidth}px, 0, 0)`
    : `translate3d(-${activeIndex * fallbackPanePercent}%, 0, 0)`;
  const trackTransition = useMemo(() => {
    if (!ready || hidden || prefersReducedMotion) return "none";
    return "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)";
  }, [hidden, prefersReducedMotion, ready]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateWidth = () => {
      const nextWidth = container.clientWidth;
      setPaneWidth((prev) => {
        if (prev === nextWidth) return prev;
        return nextWidth;
      });
    };

    updateWidth();
    const observer = new ResizeObserver(() => updateWidth());
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onScrollToTab = (event: Event) => {
      const targetTab = (event as CustomEvent<AppTab>).detail;
      if (!SWIPE_TAB_ORDER.includes(targetTab)) return;
      syncTab(targetTab);
    };
    window.addEventListener("app-scroll-to-tab", onScrollToTab);
    return () => window.removeEventListener("app-scroll-to-tab", onScrollToTab);
  }, [SWIPE_TAB_ORDER, syncTab]);

  return (
    <main
      id="main-content"
      role="main"
      ref={containerRef}
      className="snap-container"
      aria-hidden={hidden}
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        overflow: "hidden",
        overscrollBehaviorX: "none",
        touchAction: hidden ? "none" : "pan-y",
        pointerEvents: hidden ? "none" : "auto",
      }}
    >
      <div style={{ flex: 1, minHeight: 0, height: "100%", touchAction: "pan-y", overflow: "hidden" }}>
        <div
          className="snap-track"
          style={{
            ["--snap-pane-w" as string]: paneWidth ? `${paneWidth}px` : "100%",
            transform: trackTransform,
            transition: trackTransition,
            minHeight: 0,
            height: "100%",
            width: paneWidth ? `${paneWidth * SWIPE_TAB_ORDER.length}px` : `${SWIPE_TAB_ORDER.length * 100}%`,
            touchAction: "pan-y",
            willChange: "transform",
            backfaceVisibility: "hidden",
          }}
        >
          {children}
        </div>
      </div>
    </main>
  );
}
