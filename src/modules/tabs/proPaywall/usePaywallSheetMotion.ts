import { animate, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDialogFocus } from "../../hooks/useDialogFocus.js";
import { useSwipeDown } from "../../hooks/useSwipeGesture.js";

const CLOSE_EASE = [0.32, 0.72, 0, 1] as const;
const CLOSE_DURATION_SECONDS = 0.24;

export function usePaywallSheetMotion(onClose: () => void) {
  const reduceMotion = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const completedRef = useRef(false);
  const closeAnimationRef = useRef<ReturnType<typeof animate> | null>(null);

  const finalizeClose = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    onClose();
  }, [onClose]);

  const swipe = useSwipeDown(finalizeClose, !closing);

  const requestClose = useCallback(() => {
    if (completedRef.current || closing) return;
    setClosing(true);
    const sheetY = swipe.motionValue;
    if (reduceMotion) {
      queueMicrotask(finalizeClose);
      return;
    }

    const sheetHeight = swipe.paneRef.current?.clientHeight || window.innerHeight || 0;
    closeAnimationRef.current?.stop();
    closeAnimationRef.current = animate(sheetY, sheetHeight + Math.min(64, sheetHeight * 0.12), {
      duration: CLOSE_DURATION_SECONDS,
      ease: CLOSE_EASE,
      onComplete: finalizeClose,
    });
  }, [closing, finalizeClose, reduceMotion, swipe.motionValue, swipe.paneRef]);

  useDialogFocus<HTMLDivElement>({
    open: true,
    onClose: requestClose,
    dialogRef: swipe.paneRef,
    stopEscapePropagation: true,
  });

  useEffect(() => () => closeAnimationRef.current?.stop(), []);

  return {
    sheetRef: swipe.paneRef,
    sheetMotionStyle: swipe.motionStyle,
    backdropMotionStyle: swipe.backdropStyle,
    dragHandleProps: swipe.bind(),
    requestClose,
    animateEntry: !reduceMotion,
  };
}

export default usePaywallSheetMotion;
