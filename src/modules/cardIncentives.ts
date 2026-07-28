import type { TaskProgressEntry } from "./cardIncentiveTaskChain.js";
import { db } from "./utils.js";

export const CARD_INCENTIVES_KEY = "cw-card-incentives";
export const CARD_INCENTIVES_UPDATED_EVENT = "card-incentives-updated";

export type CardIncentiveKind = "earnings_match" | "task_chain" | "category_rate_boost" | "manual";
export type ManualCardIncentiveType =
  | "statement_credit"
  | "spend_bonus"
  | "earnings_match"
  | "rate_boost"
  | "other";
export type CardIncentiveStatus =
  | "tracking"
  | "action_required"
  | "holding"
  | "awaiting_post"
  | "received"
  | "missed"
  | "cancelled";

export interface CardIncentiveProjection {
  estimatedValueUsd: number;
  calculatedAt: string;
  label: "estimate";
}

export interface ConfirmedCardIncentivePayout {
  valueUsd: number;
  postedAt: string;
  confirmedAt: string;
  confirmationSource: "user";
}

export interface TrackedCardIncentive {
  id: string;
  definitionId: string;
  kind: CardIncentiveKind;
  cardId: string;
  cardName: string;
  issuer: string;
  status: CardIncentiveStatus;
  createdAt: string;
  updatedAt: string;
  accountOpenedAt?: string;
  matchEndsAt?: string;
  eligibilityConfirmedAt?: string;
  taskProgress?: TaskProgressEntry[];
  projection?: CardIncentiveProjection;
  confirmedPayout?: ConfirmedCardIncentivePayout;
  archivedAt?: string;
  title?: string;
  manualType?: ManualCardIncentiveType;
  notes?: string;
}

export interface CardIncentiveStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
}

const INCENTIVE_KINDS = new Set<CardIncentiveKind>([
  "earnings_match",
  "task_chain",
  "category_rate_boost",
  "manual",
]);
const MANUAL_INCENTIVE_TYPES = new Set<ManualCardIncentiveType>([
  "statement_credit",
  "spend_bonus",
  "earnings_match",
  "rate_boost",
  "other",
]);
const INCENTIVE_STATUSES = new Set<CardIncentiveStatus>([
  "tracking",
  "action_required",
  "holding",
  "awaiting_post",
  "received",
  "missed",
  "cancelled",
]);

function normalizeText(value: unknown, maximum: number) {
  const text = String(value || "").trim();
  return text && text.length <= maximum ? text : "";
}

function normalizeIsoDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  return Number.isFinite(new Date(`${text}T00:00:00.000Z`).getTime()) ? text : "";
}

function normalizeTimestamp(value: unknown) {
  const date = new Date(String(value || ""));
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function normalizeUsd(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 && amount <= 1_000_000
    ? Math.round(amount * 100) / 100
    : 0;
}

function normalizeTaskProgress(value: unknown): TaskProgressEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seenIds = new Set<string>();
  const entries = value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const raw = entry as Record<string, unknown>;
    const taskId = normalizeText(raw.taskId, 80);
    const completedAt = normalizeIsoDate(raw.completedAt);
    if (!taskId || !completedAt || seenIds.has(taskId)) return [];
    seenIds.add(taskId);
    return [{ taskId, completedAt }];
  });
  return entries.length > 0 ? entries : undefined;
}

function normalizeProjection(value: unknown): CardIncentiveProjection | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const estimatedValueUsd = normalizeUsd(raw.estimatedValueUsd);
  const calculatedAt = normalizeTimestamp(raw.calculatedAt);
  if (!estimatedValueUsd || !calculatedAt || raw.label !== "estimate") return undefined;
  return { estimatedValueUsd, calculatedAt, label: "estimate" };
}

function normalizeConfirmedPayout(value: unknown): ConfirmedCardIncentivePayout | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const valueUsd = normalizeUsd(raw.valueUsd);
  const postedAt = normalizeIsoDate(raw.postedAt);
  const confirmedAt = normalizeTimestamp(raw.confirmedAt);
  if (!valueUsd || !postedAt || !confirmedAt || raw.confirmationSource !== "user") return undefined;
  return { valueUsd, postedAt, confirmedAt, confirmationSource: "user" };
}

export function normalizeCardIncentive(value: unknown, index = 0): TrackedCardIncentive | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const id = normalizeText(raw.id || `card-incentive-${index + 1}`, 160);
  const definitionId = normalizeText(raw.definitionId, 160);
  const cardId = normalizeText(raw.cardId, 160);
  const cardName = normalizeText(raw.cardName, 180);
  const issuer = normalizeText(raw.issuer, 120);
  const kind = normalizeText(raw.kind, 40) as CardIncentiveKind;
  const status = normalizeText(raw.status, 40) as CardIncentiveStatus;
  const createdAt = normalizeTimestamp(raw.createdAt);
  const updatedAt = normalizeTimestamp(raw.updatedAt);
  if (
    !id ||
    !definitionId.startsWith("incentive:") ||
    !cardId ||
    !cardName ||
    !issuer ||
    !INCENTIVE_KINDS.has(kind) ||
    !INCENTIVE_STATUSES.has(status) ||
    !createdAt ||
    !updatedAt
  ) {
    return null;
  }

  // Catalog-backed projections stay blocked until their surface ships content-bound terms receipts.
  // Manual projections remain user-provided planning inputs and never count as realized value.
  const projection = kind === "manual" ? normalizeProjection(raw.projection) : undefined;
  const confirmedPayout = normalizeConfirmedPayout(raw.confirmedPayout);
  const accountOpenedAt = normalizeIsoDate(raw.accountOpenedAt);
  const matchEndsAt = normalizeIsoDate(raw.matchEndsAt);
  const eligibilityConfirmedAt = normalizeTimestamp(raw.eligibilityConfirmedAt);
  const taskProgress = normalizeTaskProgress(raw.taskProgress);
  const archivedAt = normalizeTimestamp(raw.archivedAt);
  const title = normalizeText(raw.title, 160);
  const manualType = normalizeText(raw.manualType, 40) as ManualCardIncentiveType;
  const notes = normalizeText(raw.notes, 500);
  if (kind === "manual" && (!title || !MANUAL_INCENTIVE_TYPES.has(manualType))) return null;

  return {
    id,
    definitionId,
    kind,
    cardId,
    cardName,
    issuer,
    status,
    createdAt,
    updatedAt,
    ...(accountOpenedAt ? { accountOpenedAt } : {}),
    ...(matchEndsAt ? { matchEndsAt } : {}),
    ...(eligibilityConfirmedAt ? { eligibilityConfirmedAt } : {}),
    ...(taskProgress ? { taskProgress } : {}),
    ...(projection ? { projection } : {}),
    ...(confirmedPayout ? { confirmedPayout } : {}),
    ...(archivedAt ? { archivedAt } : {}),
    ...(title ? { title } : {}),
    ...(MANUAL_INCENTIVE_TYPES.has(manualType) ? { manualType } : {}),
    ...(notes ? { notes } : {}),
  };
}

export function normalizeCardIncentives(value: unknown): TrackedCardIncentive[] {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();
  return value.flatMap((entry, index) => {
    const incentive = normalizeCardIncentive(entry, index);
    if (!incentive || seenIds.has(incentive.id)) return [];
    seenIds.add(incentive.id);
    return [incentive];
  });
}

export async function loadCardIncentives(storage: CardIncentiveStorage = db): Promise<TrackedCardIncentive[]> {
  return normalizeCardIncentives(await storage.get(CARD_INCENTIVES_KEY));
}

export async function saveCardIncentives(
  incentives: unknown,
  storage: CardIncentiveStorage = db
): Promise<TrackedCardIncentive[]> {
  const normalized = normalizeCardIncentives(incentives);
  await storage.set(CARD_INCENTIVES_KEY, normalized);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CARD_INCENTIVES_UPDATED_EVENT, { detail: normalized }));
  }
  return normalized;
}

export async function upsertCardIncentive(
  incentive: unknown,
  storage: CardIncentiveStorage = db
): Promise<TrackedCardIncentive[]> {
  const normalized = normalizeCardIncentive(incentive);
  if (!normalized) throw new Error("Invalid card incentive");
  const existing = await loadCardIncentives(storage);
  const next = existing.some((entry) => entry.id === normalized.id)
    ? existing.map((entry) => (entry.id === normalized.id ? normalized : entry))
    : [...existing, normalized];
  return saveCardIncentives(next, storage);
}

export async function archiveCardIncentive(
  incentiveId: string,
  archivedAt = new Date().toISOString(),
  storage: CardIncentiveStorage = db
): Promise<TrackedCardIncentive[]> {
  const timestamp = normalizeTimestamp(archivedAt);
  if (!timestamp) throw new Error("Invalid archive date");
  const existing = await loadCardIncentives(storage);
  return saveCardIncentives(
    existing.map((incentive) =>
      incentive.id === incentiveId
        ? { ...incentive, archivedAt: timestamp, updatedAt: timestamp }
        : incentive
    ),
    storage
  );
}

export function getEffectiveCardIncentiveStatus(
  incentive: unknown,
  referenceDate: string | Date = new Date()
): CardIncentiveStatus | null {
  const normalized = normalizeCardIncentive(incentive);
  if (!normalized) return null;
  if (
    normalized.status === "received" ||
    normalized.status === "cancelled" ||
    normalized.status === "missed"
  ) {
    return normalized.status;
  }
  if (normalized.kind !== "earnings_match" || !normalized.matchEndsAt) {
    return normalized.status;
  }
  const now = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (!Number.isFinite(now.getTime())) return normalized.status;
  const today = now.toISOString().slice(0, 10);
  return today > normalized.matchEndsAt ? "awaiting_post" : "tracking";
}

export function getConfirmedCardIncentiveValue(incentive: unknown): number {
  const normalized = normalizeCardIncentive(incentive);
  if (!normalized || normalized.status !== "received" || !normalized.confirmedPayout) return 0;
  return normalized.confirmedPayout.valueUsd;
}

export function summarizeCardIncentiveValues(incentives: unknown) {
  return normalizeCardIncentives(incentives).reduce(
    (summary, incentive) => {
      const realized = getConfirmedCardIncentiveValue(incentive);
      const projected =
        incentive.status !== "received" &&
        incentive.status !== "cancelled" &&
        incentive.status !== "missed"
          ? incentive.projection?.estimatedValueUsd || 0
          : 0;
      return {
        projectedValueUsd: Math.round((summary.projectedValueUsd + projected) * 100) / 100,
        realizedValueUsd: Math.round((summary.realizedValueUsd + realized) * 100) / 100,
      };
    },
    { projectedValueUsd: 0, realizedValueUsd: 0 }
  );
}
