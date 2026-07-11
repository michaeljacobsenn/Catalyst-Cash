// Global keyboard/paste guards for numeric inputs (wired up in App.tsx).

export function sanitizeNumericValue(value: string, allowDecimal: boolean) {
  const cleaned = value
    .replace(/[^\d.]/g, "")
    .replace(/\.(?=.*\.)/g, "");
  return allowDecimal ? cleaned : cleaned.replace(/\./g, "");
}

export function isNumericInput(element: EventTarget | null): element is HTMLInputElement {
  if (!(element instanceof HTMLInputElement)) return false;
  const inputMode = String(element.inputMode || "").toLowerCase();
  return element.type === "number" || inputMode === "decimal" || inputMode === "numeric";
}

// beforeinput delivers a whole paste/autofill as one insertion, so a
// digits-only test silently swallows "18.9" — an APR pasted from a statement
// does nothing. Accept any digits-with-one-dot run when the field can take a
// decimal and doesn't already have one. Commas stay blocked: the input-level
// sanitizer strips them, so letting "18,9" insert would corrupt it to "189"
// where a rejected insertion is merely a no-op.
export function allowsNumericInsertion(data: string, currentValue: string, allowDecimal: boolean): boolean {
  if (/^\d+$/.test(data)) return true;
  return allowDecimal && !currentValue.includes(".") && /^\d*\.\d*$/.test(data);
}
