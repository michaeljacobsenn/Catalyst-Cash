import { useId } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type { MotionStyle } from "framer-motion";
import { T } from "../constants.js";
import { X } from "../icons.js";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { Button } from "./Button.js";

export type DialogSurfaceVariant = "dialog" | "sheet" | "fullscreen";

export interface DialogSurfaceProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  ariaLabel?: string;
  variant?: DialogSurfaceVariant;
  footer?: ReactNode;
  headerAction?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  showGrabber?: boolean;
  className?: string;
  backdropStyle?: CSSProperties;
  surfaceStyle?: CSSProperties;
  contentStyle?: CSSProperties;
  portalRoot?: Element;
}

const ENTER_EASE = [0.16, 1, 0.3, 1] as const;
const DRAWER_EASE = [0.32, 0.72, 0, 1] as const;

export function DialogSurface({
  open,
  onClose,
  children,
  title,
  description,
  ariaLabel,
  variant = "dialog",
  footer,
  headerAction,
  initialFocusRef,
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = false,
  showGrabber = false,
  className,
  backdropStyle,
  surfaceStyle,
  contentStyle,
  portalRoot,
}: DialogSurfaceProps) {
  const titleId = useId();
  const descriptionId = useId();
  const reduceMotion = useReducedMotion();
  const dialogRef = useDialogFocus<HTMLDivElement>({
    open,
    onClose,
    closeOnEscape,
    ...(initialFocusRef ? { initialFocusRef } : {}),
  });

  if (typeof document === "undefined") return null;
  const root = portalRoot || document.body;
  const isSheet = variant === "sheet";
  const isFullscreen = variant === "fullscreen";
  const initialSurface = reduceMotion
    ? { opacity: 0 }
    : isSheet
      ? { opacity: 0, transform: "translate3d(0, 28px, 0)" }
      : { opacity: 0, transform: "translate3d(0, 8px, 0) scale(0.98)" };
  const exitSurface = reduceMotion
    ? { opacity: 0 }
    : isSheet
      ? { opacity: 0, transform: "translate3d(0, 20px, 0)" }
      : { opacity: 0, transform: "translate3d(0, 4px, 0) scale(0.99)" };

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="dialog-backdrop"
          data-dialog-backdrop="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: (reduceMotion ? T.motion.instantMs : T.motion.baseMs) / 1000, ease: ENTER_EASE }}
          onClick={(event) => {
            if (closeOnBackdrop && event.target === event.currentTarget) onClose();
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: T.zIndex.modal,
            display: "flex",
            alignItems: isSheet ? "flex-end" : "center",
            justifyContent: "center",
            padding: isSheet || isFullscreen ? 0 : `max(${T.spacing.lg}px, env(safe-area-inset-top)) ${T.spacing.lg}px max(${T.spacing.lg}px, env(safe-area-inset-bottom))`,
            background: "rgba(3, 6, 13, 0.72)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            overscrollBehavior: "contain",
            ...backdropStyle,
          } as MotionStyle}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={!title ? ariaLabel : undefined}
            aria-labelledby={title ? titleId : undefined}
            aria-describedby={description ? descriptionId : undefined}
            tabIndex={-1}
            className={className}
            data-dialog-surface={variant}
            initial={initialSurface}
            animate={{ opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" }}
            exit={exitSurface}
            transition={{
              duration: (reduceMotion ? T.motion.instantMs : T.motion.presentationMs) / 1000,
              ease: isSheet ? DRAWER_EASE : ENTER_EASE,
            }}
            onClick={(event) => event.stopPropagation()}
            style={{
              position: "relative",
              width: isFullscreen ? "100%" : "min(100%, 560px)",
              maxWidth: isSheet ? 680 : undefined,
              height: isFullscreen ? "100%" : undefined,
              maxHeight: isFullscreen ? "100%" : isSheet ? "calc(100dvh - 20px)" : "min(88dvh, 760px)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              color: T.text.primary,
              background: T.bg.card,
              border: isFullscreen ? "none" : `1px solid ${T.border.default}`,
              borderBottom: isSheet ? "none" : undefined,
              borderRadius: isFullscreen ? 0 : isSheet ? `${T.radius.xl}px ${T.radius.xl}px 0 0` : T.radius.xl,
              boxShadow: T.shadow.elevated,
              outline: "none",
              ...surfaceStyle,
            } as MotionStyle}
          >
            {showGrabber ? (
              <div
                aria-hidden="true"
                data-dialog-grabber="true"
                style={{
                  width: 38,
                  height: 5,
                  borderRadius: 999,
                  margin: `${T.spacing.sm}px auto ${T.spacing.xs}px`,
                  background: T.border.default,
                  flexShrink: 0,
                }}
              />
            ) : null}
            {title || description || headerAction || showCloseButton ? (
              <header
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: T.spacing.lg,
                  padding: `${T.spacing.lg}px ${T.spacing.xl}px ${T.spacing.md}px`,
                  borderBottom: `1px solid ${T.border.subtle}`,
                  flexShrink: 0,
                }}
              >
                <div style={{ minWidth: 0, display: "grid", gap: T.spacing.xs }}>
                  {title ? (
                    <h2 id={titleId} style={{ margin: 0, color: T.text.primary, fontSize: T.type.xl.fontSize, lineHeight: T.type.xl.lineHeight, fontWeight: 850 }}>
                      {title}
                    </h2>
                  ) : null}
                  {description ? (
                    <p id={descriptionId} style={{ margin: 0, color: T.text.secondary, fontSize: T.type.sm.fontSize, lineHeight: T.type.base.lineHeight }}>
                      {description}
                    </p>
                  ) : null}
                </div>
                {headerAction || (showCloseButton ? <Button variant="icon" size="small" aria-label="Close" icon={<X size={18} />} onClick={onClose} /> : null)}
              </header>
            ) : null}
            <div
              data-dialog-content="true"
              style={{
                minHeight: 0,
                overflowY: "auto",
                overscrollBehavior: "contain",
                padding: T.spacing.xl,
                WebkitOverflowScrolling: "touch",
                ...contentStyle,
              }}
            >
              {children}
            </div>
            {footer ? (
              <footer
                data-dialog-footer="true"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  flexWrap: "wrap",
                  gap: T.spacing.sm,
                  padding: `${T.spacing.md}px ${T.spacing.xl}px max(${T.spacing.lg}px, env(safe-area-inset-bottom))`,
                  borderTop: `1px solid ${T.border.subtle}`,
                  background: T.bg.card,
                  flexShrink: 0,
                }}
              >
                {footer}
              </footer>
            ) : null}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    root
  );
}

export default DialogSurface;
