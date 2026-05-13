function padDatePart(value) {
  return String(value).padStart(2, "0");
}

export function formatIsoDateMmDdYyyy(value, fallback = "") {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return fallback;
    return `${padDatePart(value.getMonth() + 1)}-${padDatePart(value.getDate())}-${value.getFullYear()}`;
  }

  const text = String(value || "").trim();
  if (!text) return fallback;

  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[2]}-${isoMatch[3]}-${isoMatch[1]}`;

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return `${padDatePart(parsed.getMonth() + 1)}-${padDatePart(parsed.getDate())}-${parsed.getFullYear()}`;
}
