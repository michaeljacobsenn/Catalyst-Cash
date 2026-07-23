import { forwardRef } from "react";
import type { AriaRole, CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from "react";
import { T } from "../constants.js";
import { sectionRowRhythmStyle } from "../sectionFrame.js";
import { motionTransition } from "./motion.js";
import { maskCurrencyNode, usePrivacyMode } from "../privacyDisplay.js";

export type FinancialRowVariant = "default" | "expanded" | "edit-mode" | "child" | "flat";
export type FinancialRowDensity = "compact" | "default" | "spacious";
export type FinancialRowDivider = "none" | "top" | "bottom" | "both";

export interface FinancialRowAccent {
  color: string;
  rail?: boolean | undefined;
  wash?: boolean | undefined;
  railOpacity?: number | undefined;
  washAlpha?: string | undefined;
}

export interface FinancialRowProps {
  visual?: ReactNode | undefined;
  title: ReactNode;
  meta?: ReactNode | undefined;
  value?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  children?: ReactNode | undefined;
  variant?: FinancialRowVariant | undefined;
  density?: FinancialRowDensity | undefined;
  divider?: FinancialRowDivider | undefined;
  accent?: FinancialRowAccent | undefined;
  indent?: boolean | undefined;
  interactive?: boolean | undefined;
  tabIndex?: number | undefined;
  role?: AriaRole | undefined;
  ariaLabel?: string | undefined;
  focused?: boolean | undefined;
  hovered?: boolean | undefined;
  pressed?: boolean | undefined;
  menuOpen?: boolean | undefined;
  className?: string | undefined;
  dataVariant?: string | undefined;
  style?: CSSProperties | undefined;
  gridStyle?: CSSProperties | undefined;
  visualStyle?: CSSProperties | undefined;
  titleStyle?: CSSProperties | undefined;
  metaStyle?: CSSProperties | undefined;
  valueStyle?: CSSProperties | undefined;
  actionsStyle?: CSSProperties | undefined;
  childrenStyle?: CSSProperties | undefined;
  onClick?: (event: MouseEvent<HTMLDivElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onMouseDown?: () => void;
  onMouseUp?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}

export const FinancialRow = forwardRef<HTMLDivElement, FinancialRowProps>(function FinancialRow({
  visual,
  title,
  meta,
  value,
  actions,
  children,
  variant = "default",
  density = "default",
  divider = "none",
  accent,
  indent = false,
  interactive = false,
  tabIndex,
  role,
  ariaLabel,
  hovered = false,
  pressed = false,
  menuOpen = false,
  className,
  dataVariant,
  style,
  gridStyle,
  visualStyle,
  titleStyle,
  metaStyle,
  valueStyle,
  actionsStyle,
  childrenStyle,
  onClick,
  onKeyDown,
  onMouseEnter,
  onMouseLeave,
  onMouseDown,
  onMouseUp,
  onFocus,
  onBlur,
}: FinancialRowProps, ref) {
  const privacyMode = usePrivacyMode();
  const isChild = variant === "child";
  const isFlat = variant === "flat";
  const isIndented = isChild || indent;
  const flatPaddingY = density === "compact" ? T.spacing.xs : density === "spacious" ? T.spacing.md : T.spacing.sm;
  const rowPaddingY = isChild ? T.spacing.xs : isFlat ? flatPaddingY : T.spacing.sm;
  const hasTopDivider = isFlat && (divider === "top" || divider === "both");
  const hasBottomDivider = isFlat && (divider === "bottom" || divider === "both");
  const renderedValue = maskCurrencyNode(value, privacyMode);
  const accentColor = accent?.color;
  const showAccentRail = isFlat && accentColor && accent.rail;
  const showAccentWash = isFlat && accentColor && accent.wash;
  const hasVisual = visual != null;

  return (
    <div
      ref={ref}
      className={className}
      data-financial-row="true"
      data-variant={dataVariant || variant}
      data-hovered={hovered ? "true" : undefined}
      data-pressed={pressed ? "true" : undefined}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      onFocus={onFocus}
      onBlur={onBlur}
      tabIndex={tabIndex ?? (interactive ? 0 : undefined)}
      role={role}
      aria-label={ariaLabel}
      style={{
        ...sectionRowRhythmStyle({
          minHeight: isChild || density === "compact" ? 44 : 52,
          paddingBlock: rowPaddingY,
          paddingInline: T.spacing.sm,
        }),
        position: "relative",
        gap: T.spacing.xs,
        paddingLeft: showAccentRail ? T.spacing.lg : T.spacing.sm,
        borderRadius: isFlat ? 0 : T.radius.md,
        border: isFlat ? "none" : `1px solid ${variant === "edit-mode" ? T.border.focus : T.border.subtle}`,
        ...(isFlat
          ? {
              borderTop: hasTopDivider ? `1px solid ${T.border.subtle}` : "none",
              borderBottom: hasBottomDivider ? `1px solid ${T.border.subtle}` : "none",
            }
          : {}),
        background: isFlat
          ? showAccentWash
            ? `linear-gradient(90deg, ${accentColor}${accent?.washAlpha || "08"} 0%, transparent 32%)`
            : "transparent"
          : hovered ? T.bg.hover : variant === "edit-mode" ? T.bg.elevated : T.bg.card,
        boxShadow: isFlat ? "none" : hovered ? T.shadow.card : variant === "expanded" ? T.shadow.card : T.shadow.sm,
        transform: isFlat ? "none" : pressed ? "translateY(1px)" : hovered ? "translateY(-1px)" : "translateY(0)",
        transition: motionTransition(["transform", "box-shadow", "background", "border-color"], T.motion.baseMs),
        // Focus ring is keyboard-only: handled globally via :focus-visible so a
        // mouse click no longer paints the browser-style outline. (focused state
        // is retained for non-outline affordances/back-compat.)
        zIndex: menuOpen ? T.zIndex.dropdown : "auto",
        minWidth: 0,
        marginLeft: isIndented ? T.spacing.lg : undefined,
        width: isIndented ? `calc(100% - ${T.spacing.lg}px)` : undefined,
        cursor: interactive ? "pointer" : undefined,
        ...style,
      }}
    >
      {showAccentRail ? (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 2,
            background: accentColor,
            opacity: accent?.railOpacity ?? 0.5,
          }}
        />
      ) : null}
      <div
        data-financial-row-grid="true"
        style={{
          display: "grid",
          gridTemplateColumns: hasVisual ? "32px minmax(0, 1fr) auto" : "minmax(0, 1fr) auto",
          gridTemplateRows: "auto auto",
          columnGap: T.spacing.sm,
          rowGap: 5,
          alignItems: "center",
          minWidth: 0,
          ...gridStyle,
        }}
      >
        {hasVisual ? <div style={{ gridColumn: 1, gridRow: "1 / 3", alignSelf: "center", minWidth: 0, ...visualStyle }}>{visual}</div> : null}
        <div style={{ gridColumn: hasVisual ? 2 : 1, gridRow: 1, minWidth: 0, ...titleStyle }}>{title}</div>
        {meta ? <div style={{ gridColumn: hasVisual ? 2 : 1, gridRow: 2, minWidth: 0, ...metaStyle }}>{meta}</div> : null}
        {renderedValue ? <div style={{ gridColumn: hasVisual ? 3 : 2, gridRow: 1, justifySelf: "end", minWidth: 0, ...valueStyle }}>{renderedValue}</div> : null}
        {actions ? (
          <div style={{ gridColumn: hasVisual ? 3 : 2, gridRow: 2, justifySelf: "end", minWidth: 0, ...actionsStyle }}>{actions}</div>
        ) : null}
      </div>
      {children ? <div style={{ minWidth: 0, ...childrenStyle }}>{children}</div> : null}
    </div>
  );
});

export default FinancialRow;
