const SHORT_CAP_PERIOD_LABELS: Record<string, string> = {
  month: "mo",
  quarter: "qtr",
  statement: "statement",
  year: "yr",
};

const LONG_CAP_PERIOD_LABELS: Record<string, string> = {
  month: "calendar month",
  quarter: "calendar quarter",
  statement: "statement cycle",
  year: "calendar year",
};

export function formatCapPeriodShort(value: string | null | undefined) {
  if (!value) return "cycle";
  return SHORT_CAP_PERIOD_LABELS[value] || value;
}

export function formatCapPeriodLong(value: string | null | undefined) {
  if (!value) return "cycle";
  return LONG_CAP_PERIOD_LABELS[value] || value;
}
