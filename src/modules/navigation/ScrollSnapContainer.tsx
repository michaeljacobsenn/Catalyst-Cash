  import { useEffect,type ReactNode } from "react";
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
  syncTab,
  SWIPE_TAB_ORDER,
  hidden,
  children,
}: ScrollSnapContainerProps) {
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
            ["--snap-pane-w" as string]: "100%",
            minHeight: 0,
            height: "100%",
            width: "100%",
            touchAction: "pan-y",
            backfaceVisibility: "hidden",
          }}
        >
          {children}
        </div>
      </div>
    </main>
  );
}
