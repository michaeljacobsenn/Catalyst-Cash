export const DEBT_TYPE_OPTIONS = [
  { key: "auto", label: "Auto" },
  { key: "student", label: "Student" },
  { key: "mortgage", label: "Mortgage" },
  { key: "personal", label: "Personal" },
  { key: "medical", label: "Medical" },
  { key: "collections", label: "Collections" },
] as const;

export type DebtTypeKey = (typeof DEBT_TYPE_OPTIONS)[number]["key"];

export const COLLECTION_STATUS_OPTIONS = [
  { key: "active", label: "Active" },
  { key: "disputed", label: "Disputed" },
  { key: "settled", label: "Settled" },
  { key: "paid", label: "Paid" },
] as const;

export type CollectionStatusKey = (typeof COLLECTION_STATUS_OPTIONS)[number]["key"];

export function isCollectionsDebtType(type?: string | null) {
  const normalized = String(type || "").trim().toLowerCase();
  return normalized === "collections" || normalized === "collection";
}

export function getDebtTypeLabel(type?: string | null) {
  const normalized = String(type || "").trim().toLowerCase();
  return DEBT_TYPE_OPTIONS.find((option) => option.key === normalized)?.label || (normalized ? normalized : "Debt");
}

export function getCollectionStatusLabel(status?: string | null) {
  const normalized = String(status || "").trim().toLowerCase();
  return COLLECTION_STATUS_OPTIONS.find((option) => option.key === normalized)?.label || "Active";
}
