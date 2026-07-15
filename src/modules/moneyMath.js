// Deterministic money math helpers.
// All currency calculations in core financial logic should be done in integer cents.

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function normalizeNumericInput(raw) {
  if (raw == null) return { valid: false, negative: false, intPart: "0", fracPart: "00" };
  let input = String(raw).trim();
  if (!input) return { valid: false, negative: false, intPart: "0", fracPart: "00" };

  const parenthesized = input.startsWith("(") && input.endsWith(")");
  if (input.includes("(") || input.includes(")")) {
    if (!parenthesized) return { valid: false, negative: false, intPart: "0", fracPart: "00" };
    input = input.slice(1, -1).trim();
  }

  input = input.replace(/[$%\s]/g, "");
  const signedNegative = input.startsWith("-");
  if (input.startsWith("-") || input.startsWith("+")) input = input.slice(1);
  const negative = parenthesized || signedNegative;

  if (input.includes(",") && !/^\d{1,3}(?:,\d{3})*(?:\.\d*)?$/.test(input)) {
    return { valid: false, negative, intPart: "0", fracPart: "00" };
  }
  input = input.replaceAll(",", "");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input)) {
    return { valid: false, negative, intPart: "0", fracPart: "00" };
  }

  const [rawInt = "0", rawFrac = ""] = input.replace(/^\./, "0.").split(".");
  const intPart = rawInt.replace(/^0+(?=\d)/, "") || "0";
  const fracPart = (rawFrac + "00").slice(0, 2);
  return { valid: true, negative, intPart, fracPart };
}

function clampBigIntToSafeInteger(value) {
  if (value > MAX_SAFE_BIGINT) return Number.MAX_SAFE_INTEGER;
  if (value < -MAX_SAFE_BIGINT) return -Number.MAX_SAFE_INTEGER;
  return Number(value);
}

function decimalToScaledInteger(value, scale) {
  const parsed = normalizeNumericInput(value);
  if (!parsed.valid) return 0;
  if (parsed.intPart.length > 16) {
    return parsed.negative ? -Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
  }
  const whole = BigInt(parsed.intPart) * BigInt(scale);
  const fractional = BigInt(parsed.fracPart.slice(0, String(scale).length - 1).padEnd(String(scale).length - 1, "0") || "0");
  const scaled = whole + fractional;
  return clampBigIntToSafeInteger(parsed.negative ? -scaled : scaled);
}

function scaleFiniteNumber(value, scale) {
  if (!Number.isFinite(value)) return 0;
  const maxInput = Number.MAX_SAFE_INTEGER / scale;
  if (Math.abs(value) >= maxInput) return Math.sign(value) * Number.MAX_SAFE_INTEGER;
  const scaled = Math.round((value + Math.sign(value || 1) * Number.EPSILON) * scale);
  return Number.isSafeInteger(scaled) ? scaled : Math.sign(value) * Number.MAX_SAFE_INTEGER;
}

export function toCents(value) {
  if (typeof value === "number") {
    return scaleFiniteNumber(value, 100);
  }
  return decimalToScaledInteger(value, 100);
}

export function fromCents(cents) {
  if (!Number.isFinite(cents)) return 0;
  return cents / 100;
}

// Percent as basis points (24.99% -> 2499 bps)
export function toBps(value) {
  if (typeof value === "number") {
    return scaleFiniteNumber(value, 100);
  }
  return decimalToScaledInteger(value, 100);
}

export function fromBps(bps) {
  if (!Number.isFinite(bps)) return 0;
  return bps / 100;
}

export function monthlyInterestCents(balanceCents, aprBps) {
  const normalizedBalance = Number(balanceCents);
  const normalizedApr = Number(aprBps);
  if (!Number.isFinite(normalizedBalance) || !Number.isFinite(normalizedApr)) return 0;
  if (normalizedBalance <= 0 || normalizedApr <= 0) return 0;
  const balance = BigInt(Math.min(Number.MAX_SAFE_INTEGER, Math.round(normalizedBalance)));
  const apr = BigInt(Math.min(Number.MAX_SAFE_INTEGER, Math.round(normalizedApr)));
  // APR in bps -> monthly rate denominator is 12 * 10,000
  const interest = (balance * apr + 60000n) / 120000n;
  return clampBigIntToSafeInteger(interest);
}

export function cmpString(a, b) {
  return String(a || "").localeCompare(String(b || ""), undefined, { sensitivity: "base" });
}
