import { useCallback, useEffect, useState } from "react";

interface NearViewportOptions {
  disabled?: boolean;
  rootMargin?: string;
}
function canObserveViewport() {
  return typeof IntersectionObserver !== "undefined";
}

export function useNearViewport({
  disabled = false,
  rootMargin = "240px 0px",
}: NearViewportOptions = {}) {
  const [target, setTarget] = useState<Element | null>(null);
  const [nearViewport, setNearViewport] = useState(() => disabled || !canObserveViewport());

  const ref = useCallback((node: Element | null) => {
    setTarget(node);
  }, []);

  useEffect(() => {
    if (disabled || nearViewport) {
      if (disabled && !nearViewport) setNearViewport(true);
      return;
    }
    if (!canObserveViewport()) {
      setNearViewport(true);
      return;
    }
    if (!target) return;

    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting || entry.intersectionRatio > 0)) return;
      setNearViewport(true);
      observer.disconnect();
    }, { rootMargin });
    observer.observe(target);
    return () => observer.disconnect();
  }, [disabled, nearViewport, rootMargin, target]);

  return { nearViewport, ref };
}
