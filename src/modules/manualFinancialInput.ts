export interface ManualFinancialInputResult {
  valid: boolean;
  value: number | null;
}

interface ManualFinancialInputOptions {
  min?: number;
  max?: number;
}

const MAX_INPUT_LENGTH = 64;
const PLAIN_DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const GROUPED_DECIMAL = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;

export const MANUAL_BANK_BALANCE_ERROR =
  "Enter a valid balance between -$1 trillion and $1 trillion.";
export const MANUAL_BANK_APY_ERROR = "Enter an APY from 0% to 100%.";

/**
 * Parses a complete, user-entered decimal. Partial prefixes such as
 * `1200oops`, exponent notation, currency symbols, and malformed grouping are
 * rejected instead of being silently coerced into financial evidence.
 */
export function parseManualFinancialInput(
  value: unknown,
  { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER }: ManualFinancialInputOptions = {}
): ManualFinancialInputResult {
  const raw = String(value ?? "").trim();
  if (!raw) return { valid: true, value: null };
  if (raw.length > MAX_INPUT_LENGTH) return { valid: false, value: null };

  const isPlain = PLAIN_DECIMAL.test(raw);
  const isGrouped = GROUPED_DECIMAL.test(raw);
  if (!isPlain && !isGrouped) return { valid: false, value: null };

  const numeric = Number(isGrouped ? raw.replaceAll(",", "") : raw);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) {
    return { valid: false, value: null };
  }
  return { valid: true, value: numeric };
}

export function parseManualBankBalance(value: unknown) {
  return parseManualFinancialInput(value, { min: -1_000_000_000_000, max: 1_000_000_000_000 });
}

export function parseManualBankApy(value: unknown) {
  return parseManualFinancialInput(value, { min: 0, max: 100 });
}
