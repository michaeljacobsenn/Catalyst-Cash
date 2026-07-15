import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { T } from "../../constants.js";
import { X } from "../../icons.js";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";
import type { MoneyInput } from "./utils.js";

interface InlineOverrideMoneyInputProps {
  value: MoneyInput | "";
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  label?: string;
  onReset?: () => void;
  resetVisible?: boolean;
  tone?: "primary" | "danger";
  accentColor?: string;
  autoFocus?: boolean;
  onCommit?: () => void;
  onCancel?: () => void;
  onEdit?: () => void;
}

export function InlineOverrideMoneyInput({
  value,
  onChange,
  placeholder = "0.00",
  label = "Amount",
  onReset,
  resetVisible = true,
  tone = "primary",
  accentColor,
  autoFocus = false,
  onCommit,
  onCancel,
  onEdit,
}: InlineOverrideMoneyInputProps) {
  const [editing, setEditing] = useState(autoFocus);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const toneColor = accentColor || (tone === "danger" ? T.status.red : T.accent.primary);
  const toneBorder = vaultColorAlpha(toneColor, "70");
  const hasValue = String(value || "").trim().length > 0;
  const displayValue = hasValue ? String(value) : placeholder;
  const canReset = resetVisible && Boolean(onReset);

  useEffect(() => {
    if (!autoFocus) return;
    setEditing(true);
  }, [autoFocus]);

  useEffect(() => {
    if (!editing) return;
    const handle = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(handle);
  }, [editing]);

  const commit = () => {
    setEditing(false);
    onCommit?.();
  };

  const cancel = () => {
    setEditing(false);
    onCancel?.();
  };

  const reset = () => {
    setEditing(false);
    onReset?.();
  };

  if (!editing) {
    return (
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: T.spacing.sm,
          minWidth: 0,
          width: "100%",
        }}
      >
        {canReset ? (
          <button
            type="button"
            onClick={reset}
            aria-label={`Reset ${label} to live value`}
            style={{
              width: 24,
              minWidth: 24,
              height: 24,
              minHeight: 24,
              borderRadius: 0,
              border: "none",
              background: "transparent",
              color: toneColor,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              padding: 0,
            }}
          >
            <X size={11} color={toneColor} strokeWidth={2.5} />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            if (onEdit) {
              onEdit();
              return;
            }
            setEditing(true);
          }}
          aria-label={`Edit ${label}`}
          style={{
            minWidth: 0,
            width: "100%",
            minHeight: 30,
            padding: "0 2px",
            border: "none",
            background: "transparent",
            borderRadius: 0,
            color: hasValue ? T.text.secondary : T.text.dim,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 5,
            fontFamily: T.font.mono,
            fontSize: 12.5,
            fontWeight: 850,
            lineHeight: 1.1,
            letterSpacing: 0,
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          <span aria-hidden="true" style={{ color: toneColor }}>
            $
          </span>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{displayValue}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: canReset ? "24px minmax(0, 1fr)" : "minmax(0, 1fr)",
        gap: T.spacing.sm,
        alignItems: "center",
        minWidth: 0,
      }}
    >
      {canReset ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={reset}
          aria-label={`Reset ${label} to live value`}
          style={{
            width: 24,
            minWidth: 24,
            height: 30,
            minHeight: 30,
            borderRadius: 0,
            border: "none",
            background: "transparent",
            color: toneColor,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            padding: 0,
          }}
        >
          <X size={11} color={toneColor} strokeWidth={2.5} />
        </button>
      ) : null}
      <div style={{ position: "relative", minWidth: 0 }}>
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            left: 2,
            top: "50%",
            transform: "translateY(-50%)",
            color: toneColor,
            fontFamily: T.font.mono,
            fontSize: 13,
            fontWeight: 800,
            transition: "color 0.2s ease",
            zIndex: 1,
          }}
        >
          $
        </span>
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          value={value}
          placeholder={placeholder}
          onChange={onChange}
          onBlur={onCancel ? cancel : commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (onCancel) {
                commit();
              } else {
                event.currentTarget.blur();
              }
            } else if (event.key === "Escape") {
              event.preventDefault();
              cancel();
            }
          }}
          aria-label={label}
          className="app-input"
          style={{
            width: "100%",
            minWidth: 0,
            height: 34,
            padding: "8px 2px 8px 18px",
            borderRadius: 0,
            background: "transparent",
            border: "none",
            borderBottom: `1.5px solid ${toneBorder}`,
            color: T.text.primary,
            fontSize: 14,
            outline: "none",
            boxSizing: "border-box",
            transition: "border-color 0.18s ease, color 0.18s ease, opacity 0.18s ease",
            fontFamily: T.font.mono,
            fontWeight: 800,
            lineHeight: 1.1,
            letterSpacing: 0,
            boxShadow: "none",
          }}
        />
      </div>
    </div>
  );
}
