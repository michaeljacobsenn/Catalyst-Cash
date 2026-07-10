import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

import { T } from "./constants.js";
import { formatIsoDateMmDdYyyy } from "./dateDisplay.js";
import { ArrowLeft, ArrowRight, Calendar } from "./icons.js";

interface DatePickerFieldProps {
  value?: string | null;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  title?: string;
  style?: CSSProperties;
  compact?: boolean;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function toIsoDate(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseIsoDate(value?: string | null) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T12:00:00`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function monthLabel(date: Date) {
  return date.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function buildCalendarDays(monthDate: Date) {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const first = new Date(year, month, 1, 12, 0, 0);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

export default function DatePickerField({
  value,
  onChange,
  ariaLabel,
  placeholder = "Select date",
  title,
  style,
  compact = false,
}: DatePickerFieldProps) {
  const pickerId = useId();
  const selectedDate = parseIsoDate(value);
  const [open, setOpen] = useState(false);
  const [monthDate, setMonthDate] = useState(() => selectedDate || new Date());
  const days = useMemo(() => buildCalendarDays(monthDate), [monthDate]);
  const selectedIso = selectedDate ? toIsoDate(selectedDate) : "";
  const selectedDisplay = selectedIso ? formatIsoDateMmDdYyyy(selectedIso) : "";
  const todayIso = toIsoDate(new Date());
  const portalTarget = typeof document === "undefined" ? null : document.body;

  useEffect(() => {
    if (!open) return undefined;
    const handleExternalOpen = (event: Event) => {
      const nextId = (event as CustomEvent<string>).detail;
      if (nextId !== pickerId) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("cc-date-picker-open", handleExternalOpen);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("cc-date-picker-open", handleExternalOpen);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, pickerId]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
    const bodyStyle = document.body.style;
    const rootStyle = document.documentElement.style;
    const previousBody = {
      position: bodyStyle.position,
      top: bodyStyle.top,
      left: bodyStyle.left,
      right: bodyStyle.right,
      width: bodyStyle.width,
      overflow: bodyStyle.overflow,
    };
    const previousRootOverflow = rootStyle.overflow;

    rootStyle.overflow = "hidden";
    bodyStyle.position = "fixed";
    bodyStyle.top = `-${scrollY}px`;
    bodyStyle.left = "0";
    bodyStyle.right = "0";
    bodyStyle.width = "100%";
    bodyStyle.overflow = "hidden";

    return () => {
      rootStyle.overflow = previousRootOverflow;
      bodyStyle.position = previousBody.position;
      bodyStyle.top = previousBody.top;
      bodyStyle.left = previousBody.left;
      bodyStyle.right = previousBody.right;
      bodyStyle.width = previousBody.width;
      bodyStyle.overflow = previousBody.overflow;
      window.scrollTo(0, scrollY);
    };
  }, [open]);

  const moveMonth = (delta: number) => {
    setMonthDate((current) => {
      const next = new Date(current);
      next.setMonth(current.getMonth() + delta);
      return next;
    });
  };

  const pickDate = (date: Date) => {
    onChange(toIsoDate(date));
    setMonthDate(date);
    setOpen(false);
  };

  const calendarOverlay = open && portalTarget ? createPortal(
    <div
      role="presentation"
      onClick={() => setOpen(false)}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2147483647,
        display: "grid",
        placeItems: "center",
        padding: "max(16px, env(safe-area-inset-top, 0px)) 14px max(16px, env(safe-area-inset-bottom, 0px))",
        minHeight: "100dvh",
        background: "rgba(2, 6, 18, 0.58)",
        backdropFilter: "blur(10px)",
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title || ariaLabel}
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "min(360px, calc(100vw - 28px))",
          maxHeight: "min(82dvh, 520px)",
          overflow: "auto",
          padding: 12,
          borderRadius: 22,
          border: `1px solid ${T.border.default}`,
          background: T.bg.elevated,
          boxShadow: "0 24px 80px rgba(0,0,0,0.48)",
          display: "grid",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)} style={calendarNavButtonStyle}>
            <ArrowLeft size={14} />
          </button>
          <div style={{ color: T.text.primary, fontSize: 15, fontWeight: 900 }}>
            {monthLabel(monthDate)}
          </div>
          <button type="button" aria-label="Next month" onClick={() => moveMonth(1)} style={calendarNavButtonStyle}>
            <ArrowRight size={14} />
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 5 }}>
          {["S", "M", "T", "W", "T", "F", "S"].map((label, index) => (
            <div key={`${label}-${index}`} style={{ textAlign: "center", color: T.text.dim, fontSize: 10, fontWeight: 900 }}>
              {label}
            </div>
          ))}
          {days.map((date) => {
            const iso = toIsoDate(date);
            const inMonth = date.getMonth() === monthDate.getMonth();
            const selected = iso === selectedIso;
            const today = iso === todayIso;
            return (
              <button
                key={iso}
                type="button"
                onClick={() => pickDate(date)}
                style={{
                  height: 38,
                  minHeight: 38,
                  borderRadius: 12,
                  border: `1px solid ${selected ? T.accent.primary : today ? `${T.accent.primary}44` : "transparent"}`,
                  background: selected ? T.accent.primary : today ? `${T.accent.primary}14` : "transparent",
                  color: selected ? "#fff" : inMonth ? T.text.primary : T.text.dim,
                  fontSize: 13,
                  fontWeight: selected || today ? 900 : 750,
                  opacity: inMonth ? 1 : 0.42,
                  cursor: "pointer",
                }}
              >
                {date.getDate()}
              </button>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" onClick={() => pickDate(new Date())} style={calendarActionButtonStyle}>
            Today
          </button>
          <button type="button" onClick={() => { onChange(""); setOpen(false); }} style={calendarActionButtonStyle}>
            Clear
          </button>
        </div>
      </div>
    </div>,
    portalTarget
  ) : null;

  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        title={title || ariaLabel}
        onClick={() => {
          setOpen((current) => {
            const nextOpen = !current;
            if (nextOpen) window.dispatchEvent(new CustomEvent("cc-date-picker-open", { detail: pickerId }));
            return nextOpen;
          });
        }}
        style={{
          width: "100%",
          minHeight: compact ? 36 : 44,
          borderRadius: compact ? 12 : 14,
          border: `1px solid ${open ? T.accent.primary : T.border.default}`,
          background: T.bg.surface,
          color: selectedIso ? T.text.primary : T.text.muted,
          padding: compact ? "0 10px" : "0 12px",
          fontSize: compact ? 11 : 13,
          fontWeight: 800,
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          textAlign: "left",
          ...style,
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {selectedDisplay || placeholder}
        </span>
        <Calendar size={compact ? 13 : 15} style={{ flexShrink: 0, color: open ? T.accent.primary : T.text.dim }} />
      </button>
      {calendarOverlay}
    </div>
  );
}

const calendarNavButtonStyle: CSSProperties = {
  width: 32,
  minWidth: 32,
  height: 32,
  minHeight: 32,
  borderRadius: 10,
  border: `1px solid ${T.border.subtle}`,
  background: T.bg.surface,
  color: T.text.secondary,
  display: "grid",
  placeItems: "center",
  cursor: "pointer",
};

const calendarActionButtonStyle: CSSProperties = {
  minHeight: 30,
  flex: 1,
  borderRadius: 10,
  border: `1px solid ${T.border.subtle}`,
  background: T.bg.surface,
  color: T.text.secondary,
  fontSize: 11,
  fontWeight: 850,
  cursor: "pointer",
};
