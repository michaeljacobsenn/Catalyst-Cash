// Draft-preservation rules for WizInput's controlled numeric fields.

export function displayNumberValue(value: string | number | null | undefined): string | number {
  if (value == null || String(value).trim() === "0") return "";
  return value;
}

// A partial decimal ("18.", ".9") or trailing zero ("18.90") parses to the
// same number the caller commits (numericInput drops the dangling dot and
// blanks a lone "."), so a strict string compare against the canonical value
// snaps the field back and silently eats the separator mid-typing — turning
// "18.9" into "189" and ".99" into "99". Keep the raw draft whenever it is
// the user's in-progress rendering of the same committed number. A bare
// leading separator reads as "0." — DECIMAL_INPUT_PATTERN invites that
// entry. Non-numeric fields fall back to the string compare.
export function draftMatchesCommittedValue(raw: string, value: string | number | null | undefined): boolean {
  if (displayNumberValue(raw) === String(value ?? "")) return true;
  if (raw.trim() === "") return false;
  const canonical = Number(String(value ?? "").replace(",", "."));
  const normalized = raw.replace(",", ".");
  const typed = Number(normalized.startsWith(".") ? `0${normalized}` : normalized);
  return Number.isFinite(canonical) && Number.isFinite(typed) && typed === canonical;
}
