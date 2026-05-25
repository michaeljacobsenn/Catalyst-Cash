import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../../constants.js";
import { Plus } from "../../icons";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";

export interface SectionAddOption {
  id: string;
  label: string;
  detail?: string;
}

interface SelectOption {
  value: string;
  label: string;
}

interface SectionAddControlProps {
  accent: string;
  buttonAriaLabel: string;
  options: SectionAddOption[];
  pickerLabel: string;
  placeholder: string;
  onSelect: (id: string) => void;
  iconOnly?: boolean;
  controlHeight?: number;
  controlWidth?: number;
}

const PICKER_VIEWPORT_PADDING = 12;
const PICKER_WIDTH = 280;

function getPickerPosition(button: HTMLElement | null, optionCount = 2) {
  if (!button || typeof window === "undefined") {
    return { top: PICKER_VIEWPORT_PADDING, left: PICKER_VIEWPORT_PADDING, width: PICKER_WIDTH, sheet: false };
  }

  const rect = button.getBoundingClientRect();
  const sheet = window.innerWidth <= 560;
  const width = Math.min(PICKER_WIDTH, window.innerWidth - PICKER_VIEWPORT_PADDING * 2);
  const left = Math.min(
    Math.max(PICKER_VIEWPORT_PADDING, rect.right - width),
    Math.max(PICKER_VIEWPORT_PADDING, window.innerWidth - width - PICKER_VIEWPORT_PADDING)
  );
  const estimatedHeight = Math.min(320, 58 + optionCount * 44);
  const topBelow = rect.bottom + T.spacing.sm;
  const topAbove = rect.top - estimatedHeight - T.spacing.sm;
  const hasRoomBelow = topBelow + estimatedHeight + PICKER_VIEWPORT_PADDING <= window.innerHeight;
  const top = hasRoomBelow ? topBelow : Math.max(PICKER_VIEWPORT_PADDING, topAbove);

  return { top, left, width, sheet };
}

export function SectionAddControl({
  accent,
  buttonAriaLabel,
  options,
  pickerLabel,
  onSelect,
  iconOnly = false,
  controlHeight = 30,
  controlWidth,
}: SectionAddControlProps) {
  const [showPicker, setShowPicker] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const [pickerPosition, setPickerPosition] = useState(() => getPickerPosition(null));
  const selectOptions = useMemo<SelectOption[]>(
    () => options.map((option) => ({ value: option.id, label: option.label })),
    [options]
  );

  useEffect(() => {
    if (!showPicker) return;

    const updatePosition = () => setPickerPosition(getPickerPosition(buttonRef.current, options.length));
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        buttonRef.current?.contains(target) ||
        pickerRef.current?.contains(target) ||
        target.closest("[data-section-add-picker-backdrop]")
      ) return;
      setShowPicker(false);
    };

    updatePosition();
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [options.length, showPicker]);

  if (!options.length) return null;

  const handleAddPress = () => {
    const firstOption = options[0];
    if (options.length === 1 && firstOption) {
      onSelect(firstOption.id);
      return;
    }
    setShowPicker((current) => !current);
  };

  const handleSelect = (id: string) => {
    setShowPicker(false);
    onSelect(id);
  };

  return (
    <div style={{ position: "relative", flexShrink: 0 }}>
      <button type="button"
        ref={buttonRef}
        aria-label={buttonAriaLabel}
        className="hover-btn"
        onClick={handleAddPress}
        style={{
          display: "flex",
          alignItems: "center",
          gap: iconOnly ? 0 : 5,
          minWidth: iconOnly ? (controlWidth ?? controlHeight) : undefined,
          height: controlHeight,
          minHeight: controlHeight,
          width: iconOnly ? (controlWidth ?? controlHeight) : undefined,
          padding: iconOnly ? 0 : "0 0 0 10px",
          borderRadius: 0,
          border: "none",
          borderLeft: iconOnly ? "none" : `1px solid ${vaultColorAlpha(accent, "34")}`,
          background: "transparent",
          color: accent,
          fontSize: 11,
          fontWeight: 850,
          fontFamily: T.font.sans,
          letterSpacing: 0,
          justifyContent: "center",
          whiteSpace: "nowrap",
          boxShadow: "none",
          transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
        }}
      >
        <Plus size={13} strokeWidth={2.8} />
        {iconOnly ? null : "Add"}
      </button>

      {showPicker && options.length > 1 && typeof document !== "undefined" ? createPortal(
        <>
          <div
            data-section-add-picker-backdrop
            onMouseDown={() => setShowPicker(false)}
            onTouchStart={() => setShowPicker(false)}
            style={{
              position: "fixed",
              inset: 0,
              background: pickerPosition.sheet ? "rgba(0,0,0,0.42)" : "transparent",
              backdropFilter: pickerPosition.sheet ? "blur(8px)" : undefined,
              WebkitBackdropFilter: pickerPosition.sheet ? "blur(8px)" : undefined,
              zIndex: 99998,
            }}
          />
          <div
            ref={pickerRef}
            data-section-add-picker
            data-picker-label={pickerLabel}
            role="listbox"
            aria-label={pickerLabel}
            style={{
              position: "fixed",
              ...(pickerPosition.sheet
                ? {
                    left: PICKER_VIEWPORT_PADDING,
                    right: PICKER_VIEWPORT_PADDING,
                    bottom: `calc(env(safe-area-inset-bottom, 0px) + ${PICKER_VIEWPORT_PADDING}px)`,
                    width: "auto",
                  }
                : {
                    top: pickerPosition.top,
                    left: pickerPosition.left,
                    width: pickerPosition.width,
                  }),
              padding: `${T.spacing.sm + 2}px ${T.spacing.md}px`,
              borderRadius: T.radius.md,
              border: `1px solid ${T.border.subtle}`,
              background: T.bg.card,
              display: "grid",
              gap: T.spacing.xs,
              boxShadow: T.shadow.elevated,
              zIndex: 99999,
            }}
          >
            <div
              style={{
                fontSize: 10,
                fontWeight: 800,
                color: T.text.dim,
                fontFamily: T.font.mono,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
                padding: `${T.spacing.xs}px ${T.spacing.xs}px ${T.spacing.sm - 2}px`,
              }}
            >
              {pickerLabel}
            </div>
            {selectOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => handleSelect(option.value)}
                className="hover-btn"
                style={{
                  width: "100%",
                  minHeight: 40,
                  padding: `${T.spacing.sm}px ${T.spacing.sm + 2}px`,
                  borderRadius: T.radius.sm,
                  border: "none",
                  background: "transparent",
                  color: T.text.primary,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-start",
                  textAlign: "left",
                  fontSize: 13,
                  fontWeight: 750,
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        </>,
        document.body
      ) : null}
    </div>
  );
}
