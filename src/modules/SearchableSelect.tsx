import type { ChangeEvent, CSSProperties, TouchEvent as ReactTouchEvent } from "react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { T } from "./constants.js";
import { ChevronDown, Search, X } from "./icons";
import InputClearButton from "./components/InputClearButton";

interface SearchableOption {
  value: string;
  label: string;
  group?: string;
}

interface SearchableSelectProps {
  options?: SearchableOption[];
  value?: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  style?: CSSProperties;
  maxHeight?: number;
  displayValue?: string;
  disabled?: boolean;
  allowCustom?: boolean;
  customOptionLabel?: (value: string) => string;
  forceSheet?: boolean;
  buttonStyle?: CSSProperties;
  triggerClassName?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

const MENU_MARGIN = 12;
const NESTED_OVERLAY_Z_INDEX = 100010;
const MOBILE_QUERY = "(max-width: 640px), (pointer: coarse)";

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function prefersSheetMode() {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.(MOBILE_QUERY).matches || window.innerWidth <= 640;
}

function prefersReducedMotion() {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || false;
}

export default function SearchableSelect({
  options = [],
  value,
  onChange,
  placeholder = "Select",
  searchPlaceholder = "Search options",
  style = {},
  maxHeight = 280,
  displayValue,
  disabled = false,
  allowCustom = false,
  customOptionLabel,
  forceSheet = false,
  buttonStyle,
  triggerClassName,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sheetMode, setSheetMode] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const sheetDragStartY = useRef<number | null>(null);
  const sheetDragStartTime = useRef(0);
  const sheetDragOffset = useRef(0);
  const sheetPendingOffset = useRef(0);
  const sheetAnimationFrame = useRef<number | null>(null);
  const sheetCloseTimer = useRef<number | null>(null);
  const sheetClosing = useRef(false);
  const [dropPos, setDropPos] = useState({ top: 0, left: 0, width: 320, flip: false });
  const dropdownId = useId();

  const clearSheetAnimationFrame = useCallback(() => {
    if (sheetAnimationFrame.current != null) {
      window.cancelAnimationFrame(sheetAnimationFrame.current);
      sheetAnimationFrame.current = null;
    }
  }, []);

  const resetSheetGesture = useCallback((resetElement = true) => {
    clearSheetAnimationFrame();
    if (sheetCloseTimer.current != null) {
      window.clearTimeout(sheetCloseTimer.current);
      sheetCloseTimer.current = null;
    }
    sheetDragStartY.current = null;
    sheetDragStartTime.current = 0;
    sheetDragOffset.current = 0;
    sheetPendingOffset.current = 0;
    sheetClosing.current = false;
    if (resetElement && sheetRef.current) {
      sheetRef.current.style.transition = "";
      sheetRef.current.style.transform = "";
      sheetRef.current.style.opacity = "";
      sheetRef.current.style.willChange = "";
      sheetRef.current.style.animation = "";
      delete sheetRef.current.dataset.dragging;
    }
  }, [clearSheetAnimationFrame]);

  const commitClose = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  const close = useCallback(() => {
    if (!sheetMode || !open) {
      commitClose();
      resetSheetGesture();
      return;
    }

    if (sheetClosing.current) return;
    const sheet = sheetRef.current;
    sheetClosing.current = true;
    clearSheetAnimationFrame();
    sheetDragStartY.current = null;
    sheetDragStartTime.current = 0;
    sheetDragOffset.current = 0;
    sheetPendingOffset.current = 0;

    let settled = false;
    let cleanupTransitionEnd = () => {};
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanupTransitionEnd();
      if (sheetCloseTimer.current != null) {
        window.clearTimeout(sheetCloseTimer.current);
        sheetCloseTimer.current = null;
      }
      commitClose();
      sheetClosing.current = false;
      resetSheetGesture(false);
    };

    if (!sheet) {
      finish();
      return;
    }

    const closeDistance = Math.ceil(sheet.getBoundingClientRect().height + 48);
    if (prefersReducedMotion()) {
      finish();
      return;
    }

    const handleTransitionEnd = (event: TransitionEvent) => {
      if (event.target === sheet && event.propertyName === "transform") finish();
    };
    sheet.addEventListener("transitionend", handleTransitionEnd);
    cleanupTransitionEnd = () => sheet.removeEventListener("transitionend", handleTransitionEnd);

    sheet.dataset.dragging = "false";
    sheet.style.animation = "none";
    sheet.style.willChange = "transform, opacity";
    sheet.style.transition = "none";
    sheet.style.opacity = "1";
    sheet.getBoundingClientRect();
    sheetAnimationFrame.current = window.requestAnimationFrame(() => {
      sheetAnimationFrame.current = null;
      if (!sheetClosing.current || sheetRef.current !== sheet) return;
      sheet.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 170ms ease-out";
      sheet.style.transform = `translate3d(0, ${closeDistance}px, 0)`;
      sheet.style.opacity = "0.94";
    });
    sheetCloseTimer.current = window.setTimeout(finish, 280);
  }, [clearSheetAnimationFrame, commitClose, open, resetSheetGesture, sheetMode]);

  const moveSheetTo = useCallback((offset: number) => {
    sheetDragOffset.current = offset;
    sheetPendingOffset.current = offset;
    if (sheetAnimationFrame.current != null) return;
    sheetAnimationFrame.current = window.requestAnimationFrame(() => {
      sheetAnimationFrame.current = null;
      const sheet = sheetRef.current;
      if (!sheet || sheetClosing.current) return;
      const y = Math.max(0, sheetPendingOffset.current);
      sheet.dataset.dragging = y > 0 ? "true" : "false";
      sheet.style.transition = y > 0 ? "none" : "";
      sheet.style.willChange = y > 0 ? "transform" : "";
      sheet.style.transform = y > 0 ? `translate3d(0, ${y.toFixed(1)}px, 0)` : "";
    });
  }, []);

  const settleSheetOpen = useCallback(() => {
    const sheet = sheetRef.current;
    clearSheetAnimationFrame();
    sheetDragOffset.current = 0;
    sheetPendingOffset.current = 0;
    if (!sheet) return;
    sheet.dataset.dragging = "false";
    sheet.style.willChange = "transform";
    sheet.style.transition = "transform 190ms cubic-bezier(0.22, 1, 0.36, 1)";
    sheet.style.transform = "translate3d(0, 0, 0)";
    window.setTimeout(() => {
      if (sheetRef.current === sheet && !sheetClosing.current) {
        sheet.style.transition = "";
        sheet.style.transform = "";
        sheet.style.willChange = "";
      }
    }, 195);
  }, [clearSheetAnimationFrame]);

  const handleSheetTouchStart = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button,input,textarea,select")) return;
    event.stopPropagation();
    sheetDragStartY.current = event.touches[0]?.clientY ?? null;
    sheetDragStartTime.current = event.timeStamp || performance.now();
    sheetDragOffset.current = 0;
    sheetPendingOffset.current = 0;
    moveSheetTo(0);
    if (sheetRef.current) {
      sheetRef.current.style.animation = "none";
      sheetRef.current.style.transition = "none";
    }
  }, [moveSheetTo]);

  const handleSheetTouchMove = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    event.stopPropagation();
    if (sheetDragStartY.current == null || sheetClosing.current) return;
    const currentY = event.touches[0]?.clientY ?? sheetDragStartY.current;
    const rawOffset = Math.max(0, currentY - sheetDragStartY.current);
    if (rawOffset > 4 && event.cancelable) event.preventDefault();
    const nextOffset = rawOffset > 150 ? 150 + (rawOffset - 150) * 0.28 : rawOffset;
    moveSheetTo(Math.min(nextOffset, 240));
  }, [moveSheetTo]);

  const handleSheetTouchEnd = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    event.stopPropagation();
    const elapsed = Math.max(1, (event.timeStamp || performance.now()) - sheetDragStartTime.current);
    const velocity = sheetDragOffset.current / elapsed;
    if (sheetDragOffset.current > 92 || (sheetDragOffset.current > 46 && velocity > 0.45)) close();
    else settleSheetOpen();
    sheetDragStartY.current = null;
    sheetDragStartTime.current = 0;
  }, [close, settleSheetOpen]);

  const calcPosition = useCallback(() => {
    if (!ref.current) return;
    const useSheet = forceSheet || prefersSheetMode();
    setSheetMode(useSheet);
    if (useSheet) return;

    const rect = ref.current.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const menuWidth = Math.min(Math.max(rect.width, 300), viewportWidth - MENU_MARGIN * 2);
    const left = clamp(rect.left, MENU_MARGIN, Math.max(MENU_MARGIN, viewportWidth - menuWidth - MENU_MARGIN));
    const flip = spaceBelow < maxHeight + 76 && spaceAbove > spaceBelow;

    setDropPos({
      top: flip ? rect.top - 6 : rect.bottom + 6,
      left,
      width: menuWidth,
      flip,
    });
  }, [forceSheet, maxHeight]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent | TouchEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (ref.current && !ref.current.contains(target) && !target.closest("[data-ss-portal]")) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("touchstart", handler, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("touchstart", handler);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    calcPosition();

    const onMove = () => calcPosition();
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    window.visualViewport?.addEventListener("resize", onMove);
    window.visualViewport?.addEventListener("scroll", onMove);
    return () => {
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
      window.visualViewport?.removeEventListener("resize", onMove);
      window.visualViewport?.removeEventListener("scroll", onMove);
    };
  }, [open, calcPosition]);

  useEffect(() => () => resetSheetGesture(), [resetSheetGesture]);

  useEffect(() => {
    if (!open || !sheetMode) return;
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [open, sheetMode]);

  useEffect(() => {
    if (open && inputRef.current && !sheetMode) inputRef.current.focus({ preventScroll: true });
  }, [open, sheetMode]);

  const filtered = useMemo(() => {
    if (!query.trim()) return options;
    const q = query.toLowerCase();
    return options.filter(
      (o) =>
        (o.label || "").toLowerCase().includes(q) ||
        (o.value || "").toLowerCase().includes(q) ||
        (o.group || "").toLowerCase().includes(q)
    );
  }, [options, query]);
  const customValue = query.trim();
  const hasExactCustomMatch = useMemo(
    () => options.some((o) => (o.value || "").toLowerCase() === customValue.toLowerCase() || (o.label || "").toLowerCase() === customValue.toLowerCase()),
    [customValue, options]
  );
  const showCustomOption = allowCustom && customValue.length > 0 && !hasExactCustomMatch;

  const hasGroups = options.some((o) => o.group);
  const grouped = useMemo(() => {
    if (!hasGroups) return null;
    const groups: Record<string, SearchableOption[]> = {};
    filtered.forEach((o) => {
      const group = o.group || "Other";
      groups[group] = groups[group] || [];
      groups[group].push(o);
    });
    return groups;
  }, [filtered, hasGroups]);

  const selectedLabel = options.find((o) => o.value === value)?.label || (value ? String(value) : "");

  const choose = useCallback((optionValue: string) => {
    onChange(optionValue);
    close();
  }, [close, onChange]);

  const renderOption = (o: SearchableOption, index: number) => {
    const selected = o.value === value;
    return (
      <button
        key={`${o.group || "option"}-${o.value || "empty"}-${index}`}
        type="button"
        role="option"
        aria-selected={selected}
        onClick={() => choose(o.value)}
        style={{
          width: "100%",
          minHeight: 46,
          padding: "11px 14px",
          border: "none",
          borderRadius: 12,
          background: selected ? `${T.accent.primary}14` : "transparent",
          color: selected ? T.accent.primary : T.text.primary,
          fontSize: 13,
          textAlign: "left",
          cursor: "pointer",
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 10,
          fontFamily: "inherit",
          fontWeight: selected ? 800 : 650,
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.label}</span>
        {selected && (
          <span style={{ width: 7, height: 7, borderRadius: 999, background: T.accent.primary, boxShadow: `0 0 12px ${T.accent.primary}55` }} />
        )}
      </button>
    );
  };

  const searchBox = (
    <div style={{ padding: sheetMode ? "14px 14px 8px" : "10px 10px 7px", borderBottom: `1px solid ${T.border.subtle}` }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "18px minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 8,
          borderRadius: 14,
          border: `1px solid ${T.border.default}`,
          background: `linear-gradient(180deg, ${T.bg.base}, ${T.bg.surface})`,
          padding: "0 10px",
          boxShadow: `inset 0 1px 0 rgba(255,255,255,0.04)`,
        }}
      >
        <Search size={15} color={T.text.dim} />
        <input
          ref={inputRef}
          type="search"
          inputMode="search"
          aria-label="Filter options"
          value={query}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
          placeholder={searchPlaceholder}
          style={{
            width: "100%",
            height: 42,
            border: "none",
            background: "transparent",
            color: T.text.primary,
            fontSize: 14,
            outline: "none",
            fontFamily: "inherit",
            boxSizing: "border-box",
          }}
        />
        <InputClearButton
          ariaLabel="Clear search"
          inputRef={inputRef}
          onClear={() => setQuery("")}
          visible={Boolean(query)}
        />
      </div>
    </div>
  );

  const optionList = (
    <div
      id={dropdownId}
      role="listbox"
      style={{
        maxHeight: sheetMode ? "min(48dvh, 380px)" : maxHeight,
        overflowY: "auto",
        padding: 8,
      }}
    >
      {showCustomOption && (
        <button
          type="button"
          role="option"
          aria-selected={false}
          onClick={() => choose(customValue)}
          style={{
            width: "100%",
            minHeight: 46,
            padding: "11px 14px",
            border: "none",
            borderRadius: 12,
            background: `${T.accent.primary}10`,
            color: T.accent.primary,
            fontSize: 13,
            textAlign: "left",
            cursor: "pointer",
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) auto",
            alignItems: "center",
            gap: 10,
            fontFamily: "inherit",
            fontWeight: 800,
          }}
        >
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {customOptionLabel ? customOptionLabel(customValue) : `Use "${customValue}"`}
          </span>
        </button>
      )}

      {filtered.length === 0 && !showCustomOption && (
        <div style={{ padding: "18px 14px", fontSize: 12, color: T.text.muted, textAlign: "center" }}>
          No matches
        </div>
      )}

      {hasGroups && grouped
        ? (Object.entries(grouped) as Array<[string, SearchableOption[]]>).map(([group, items]) => (
            <div key={group} style={{ paddingTop: 4 }}>
              <div
                style={{
                  padding: "8px 8px 5px",
                  fontSize: 10,
                  fontWeight: 900,
                  color: T.text.dim,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  fontFamily: T.font.mono,
                }}
              >
                {group}
              </div>
              {items.map(renderOption)}
            </div>
          ))
        : filtered.map(renderOption)}
    </div>
  );

  const menu = open
    ? createPortal(
        sheetMode ? (
          <div
            data-ss-portal
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) close();
            }}
            onTouchStart={(event) => {
              if (event.target === event.currentTarget) close();
            }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: NESTED_OVERLAY_Z_INDEX,
              background: "rgba(0,0,0,0.46)",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
              padding: "14px 12px calc(env(safe-area-inset-bottom, 0px) + 12px)",
            }}
          >
            <div
              ref={sheetRef}
              data-searchable-sheet
              style={{
                width: "min(100%, 520px)",
                maxHeight: "76dvh",
                borderRadius: 24,
                border: `1px solid ${T.border.default}`,
                background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
                boxShadow: "0 28px 70px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.06)",
                overflow: "hidden",
                animation: "slideUp .18s ease-out both",
                transform: "translate3d(0, 0, 0)",
                backfaceVisibility: "hidden",
                contain: "layout paint",
                willChange: "transform",
              }}
            >
              <div
                onTouchStart={handleSheetTouchStart}
                onTouchMove={handleSheetTouchMove}
                onTouchEnd={handleSheetTouchEnd}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  alignItems: "center",
                  gap: 12,
                  padding: "8px 16px 0",
                  touchAction: "none",
                  userSelect: "none",
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    gridColumn: "1 / -1",
                    width: 48,
                    height: 5,
                    margin: "0 auto 7px",
                    borderRadius: 999,
                    background: "rgba(148, 163, 184, 0.28)",
                  }}
                />
                <div>
                  <div style={{ fontSize: 10, fontFamily: T.font.mono, letterSpacing: "0.1em", textTransform: "uppercase", color: T.text.dim, fontWeight: 900 }}>
                    Choose option
                  </div>
                  <div style={{ fontSize: 15, color: T.text.primary, fontWeight: 850, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {selectedLabel || placeholder}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close options"
                  onClick={close}
                  style={{
                    width: 44,
                    minWidth: 44,
                    height: 44,
                    minHeight: 44,
                    borderRadius: 14,
                    border: `1px solid ${T.border.default}`,
                    background: T.bg.surface,
                    color: T.text.muted,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <X size={18} />
                </button>
              </div>
              {searchBox}
              {optionList}
            </div>
          </div>
        ) : (
          <div
            data-ss-portal
            style={{
              position: "fixed",
              ...(dropPos.flip
                ? { bottom: window.innerHeight - dropPos.top, left: dropPos.left }
                : { top: dropPos.top, left: dropPos.left }),
              width: dropPos.width,
              zIndex: NESTED_OVERLAY_Z_INDEX,
              borderRadius: 18,
              border: `1px solid ${T.border.default}`,
              background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
              boxShadow: "0 22px 52px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.05)",
              overflow: "hidden",
              maxHeight: maxHeight + 72,
              display: "flex",
              flexDirection: dropPos.flip ? "column-reverse" : "column",
              animation: dropPos.flip ? "slideUpMenu .18s ease-out both" : "slideUp .18s ease-out both",
            }}
          >
            {searchBox}
            {optionList}
          </div>
        ),
        document.body
      )
    : null;

  return (
    <div ref={ref} style={{ position: "relative", width: "100%", minWidth: 0, maxWidth: "100%", ...style }}>
      <button
        type="button"
        className={["searchable-select-trigger", triggerClassName].filter(Boolean).join(" ")}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? dropdownId : undefined}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (open) {
            close();
            return;
          }
          resetSheetGesture();
          setSheetMode(forceSheet || prefersSheetMode());
          setOpen(true);
          setQuery("");
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            resetSheetGesture();
            setSheetMode(forceSheet || prefersSheetMode());
            setOpen(true);
          }
          if (e.key === "Escape") close();
        }}
        style={{
          width: "100%",
          minWidth: 0,
          maxWidth: "100%",
          minHeight: 44,
          padding: "10px 11px",
          borderRadius: 14,
          border: `1px solid ${open ? T.accent.primarySoft : T.border.default}`,
          background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
          color: selectedLabel ? T.text.primary : T.text.muted,
          fontSize: 13,
          textAlign: "left",
          cursor: disabled ? "not-allowed" : "pointer",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontFamily: "inherit",
          transition: "border-color .18s ease, box-shadow .18s ease, transform .18s ease, opacity .18s ease",
          boxSizing: "border-box",
          opacity: disabled ? 0.55 : 1,
          boxShadow: open ? `0 0 0 3px ${T.accent.primary}18, 0 16px 28px rgba(0,0,0,0.12)` : "inset 0 1px 0 rgba(255,255,255,0.04)",
          ...buttonStyle,
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
          {displayValue || selectedLabel || placeholder}
        </span>
        <span
          style={{
            color: open ? T.accent.primary : T.text.dim,
            marginLeft: 8,
            flexShrink: 0,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 22,
            height: 22,
            borderRadius: 999,
            background: open ? `${T.accent.primary}14` : T.bg.surface,
            border: `1px solid ${open ? T.accent.primarySoft : T.border.subtle}`,
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform .18s ease, color .18s ease, background .18s ease",
          }}
        >
          <ChevronDown size={14} />
        </span>
      </button>

      {menu}
    </div>
  );
}
