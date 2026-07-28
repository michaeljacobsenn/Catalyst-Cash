import { forwardRef, useEffect, useState } from "react";
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { Loader2 } from "../icons.js";
import { T } from "../constants.js";
import { canHoverMotion, motionTransition } from "./motion.js";

export type ButtonVariant = "primary" | "secondary" | "tertiary" | "destructive" | "icon";
export type ButtonSize = "small" | "medium" | "large";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

const SIZE_STYLES: Record<ButtonSize, { minHeight: number; padding: string; fontSize: number; lineHeight: number; iconSize: number; gap: number }> = {
  small: {
    minHeight: T.buttonHeight.sm,
    padding: `${T.spacing.sm - T.spacing.xs / 2}px ${T.spacing.md}px`,
    fontSize: T.type.sm.fontSize,
    lineHeight: T.type.sm.lineHeight,
    iconSize: T.spacing.lg,
    gap: T.spacing.sm - T.spacing.xs / 2,
  },
  medium: {
    minHeight: T.buttonHeight.md,
    padding: `${T.spacing.sm + T.spacing.xs / 2}px ${T.spacing.lg}px`,
    fontSize: T.type.sm.fontSize + 1,
    lineHeight: T.type.sm.lineHeight,
    iconSize: T.spacing.lg + T.spacing.xs / 2,
    gap: T.spacing.sm,
  },
  large: {
    minHeight: T.buttonHeight.lg,
    padding: `${T.spacing.md}px ${T.spacing.xl}px`,
    fontSize: T.type.lg.fontSize - 1,
    lineHeight: T.type.lg.lineHeight,
    iconSize: T.spacing.xl - T.spacing.xs,
    gap: T.spacing.md - T.spacing.xs / 2,
  },
};

function getVariantStyle(variant: ButtonVariant, pressed: boolean, hovered: boolean, disabled: boolean): CSSProperties {
  const interactiveOffset = pressed ? "translateY(1px)" : hovered && !disabled ? "translateY(-1px)" : "translateY(0)";
  const base: CSSProperties = {
    transform: interactiveOffset,
    boxShadow: hovered && !disabled ? T.shadow.card : T.shadow.sm,
  };

  if (variant === "primary") {
    return {
      ...base,
      background: disabled ? T.bg.surface : hovered ? T.accent.primary : T.accent.primaryDeep,
      borderColor: disabled ? T.border.subtle : T.accent.primarySoft,
      color: disabled ? T.text.muted : T.accent.onPrimary,
    };
  }
  if (variant === "destructive") {
    return {
      ...base,
      background: disabled ? T.bg.surface : T.status.redDim,
      borderColor: disabled ? T.border.subtle : T.status.red,
      color: disabled ? T.text.muted : T.status.red,
    };
  }
  if (variant === "tertiary") {
    return {
      ...base,
      background: hovered && !disabled ? T.bg.hover : "transparent",
      borderColor: "transparent",
      color: disabled ? T.text.muted : T.accent.primary,
      boxShadow: "none",
    };
  }
  if (variant === "icon") {
    return {
      ...base,
      background: hovered && !disabled ? T.bg.hover : T.bg.surface,
      borderColor: T.border.subtle,
      color: disabled ? T.text.muted : T.text.secondary,
    };
  }
  return {
    ...base,
    background: hovered && !disabled ? T.bg.hover : T.bg.elevated,
    borderColor: T.border.default,
    color: disabled ? T.text.muted : T.text.primary,
  };
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    children,
    variant = "secondary",
    size = "medium",
    loading = false,
    icon,
    disabled,
    style,
    type = "button",
    onMouseDown,
    onMouseUp,
    onMouseLeave,
    onMouseEnter,
    onPointerDown,
    onPointerUp,
    onPointerCancel,
    onFocus,
    onBlur,
    ...props
  },
  ref
) {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const isDisabled = Boolean(disabled || loading);
  const sizeStyle = SIZE_STYLES[size];
  const hoverCapable = canHoverMotion();

  const isIconOnly = variant === "icon";
  const missingIconLabel = isIconOnly && !props["aria-label"];
  useEffect(() => {
    if (missingIconLabel) console.warn('Button variant="icon" requires an aria-label.');
  }, [missingIconLabel]);

  const buttonStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: isIconOnly ? sizeStyle.minHeight : undefined,
    minHeight: sizeStyle.minHeight,
    padding: isIconOnly ? 0 : sizeStyle.padding,
    gap: sizeStyle.gap,
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: isIconOnly ? T.radius.md : T.radius.lg,
    fontFamily: T.font.sans,
    fontSize: sizeStyle.fontSize,
    fontWeight: 800,
    lineHeight: sizeStyle.lineHeight,
    cursor: isDisabled ? "not-allowed" : "pointer",
    opacity: isDisabled ? 0.58 : 1,
    transition: motionTransition(["transform", "box-shadow", "background", "border-color", "opacity"], T.motion.fastMs),
    // Keyboard-only focus ring via global :focus-visible (no mouse-click outline).
    whiteSpace: "nowrap",
    userSelect: "none",
    WebkitTapHighlightColor: "transparent",
    ...getVariantStyle(variant, pressed, hovered, isDisabled),
    ...style,
  };

  const iconNode = loading ? <Loader2 aria-hidden="true" size={sizeStyle.iconSize} /> : icon;

  return (
    <button
      {...props}
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-label={missingIconLabel ? "Icon button missing aria-label" : props["aria-label"]}
      aria-busy={loading || undefined}
      data-ui-control="button"
      data-variant={variant}
      data-size={size}
      data-loading={loading ? "true" : undefined}
      data-accessibility-error={missingIconLabel ? "icon-aria-label-required" : undefined}
      onMouseEnter={(event) => {
        if (hoverCapable) setHovered(true);
        onMouseEnter?.(event);
      }}
      onMouseLeave={(event) => {
        setHovered(false);
        setPressed(false);
        onMouseLeave?.(event);
      }}
      onMouseDown={(event) => {
        setPressed(true);
        onMouseDown?.(event);
      }}
      onMouseUp={(event) => {
        setPressed(false);
        onMouseUp?.(event);
      }}
      onPointerDown={(event) => {
        if (!isDisabled && event.button === 0) setPressed(true);
        onPointerDown?.(event);
      }}
      onPointerUp={(event) => {
        setPressed(false);
        onPointerUp?.(event);
      }}
      onPointerCancel={(event) => {
        setPressed(false);
        onPointerCancel?.(event);
      }}
      onFocus={(event) => {
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setPressed(false);
        onBlur?.(event);
      }}
      style={buttonStyle}
    >
      {iconNode ? <span style={{ display: "inline-flex", lineHeight: 0 }}>{iconNode}</span> : null}
      {isIconOnly ? null : children}
    </button>
  );
});

export default Button;
