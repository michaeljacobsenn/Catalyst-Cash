import type { CSSProperties, RefObject } from "react";

import { T } from "../constants.js";
import { X } from "../icons";
import "./InputClearButton.css";

interface InputClearButtonProps {
  ariaLabel: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onClear: () => void;
  visible: boolean;
  style?: CSSProperties;
}

type InputClearButtonStyle = CSSProperties & {
  "--input-clear-color": string;
  "--input-clear-focus-color": string;
  "--input-clear-focus-offset": string;
  "--input-clear-focus-width": string;
};

export default function InputClearButton({
  ariaLabel,
  inputRef,
  onClear,
  visible,
  style,
}: InputClearButtonProps) {
  const buttonStyle: InputClearButtonStyle = {
    "--input-clear-color": T.accent.primary,
    "--input-clear-focus-color": T.accent.primary,
    "--input-clear-focus-offset": `${T.focusRing.offset}px`,
    "--input-clear-focus-width": `${T.focusRing.width}px`,
    ...style,
  };

  return (
    <button
      type="button"
      className="input-clear-button"
      data-visible={String(visible)}
      aria-label={ariaLabel}
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      onPointerDown={event => event.preventDefault()}
      onClick={() => {
        onClear();
        inputRef.current?.focus({ preventScroll: true });
      }}
      style={buttonStyle}
    >
      <X size={14} aria-hidden="true" />
    </button>
  );
}
