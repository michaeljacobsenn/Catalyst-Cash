import { db } from "../utils.js";

const SNOOZES_KEY = "potential-opportunity-snoozes-v2";
const LEGACY_DISMISSALS_KEY = "potential-opportunity-dismissals";
const LEGACY_SUPPRESSIONS_KEY = "potential-opportunity-suppressions";
const NOT_RELEVANT_KEY = "potential-opportunity-not-relevant-v1";
const MAX_SNOOZES = 100;
const MAX_SNOOZE_CANDIDATES = MAX_SNOOZES * 4;
const MAX_IDENTITY_LENGTH = 240;
const MINIMUM_SNOOZE_MS = 15 * 60 * 1000;
const MAX_SNOOZE_SPAN_MS = 32 * 24 * 60 * 60 * 1000;
const MAX_SNOOZE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_NOT_RELEVANT_RECORDS = 200;
const MAX_NOT_RELEVANT_CANDIDATES = MAX_NOT_RELEVANT_RECORDS * 4;
const NOT_RELEVANT_LIFETIME_MS = 366 * 24 * 60 * 60 * 1000;
const POTENTIAL_OPPORTUNITY_PREFERENCE_KEYS = [
  SNOOZES_KEY,
  NOT_RELEVANT_KEY,
  LEGACY_DISMISSALS_KEY,
  LEGACY_SUPPRESSIONS_KEY,
] as const;

export const POTENTIAL_OPPORTUNITY_SNOOZES_UPDATED_EVENT = "catalyst-potential-opportunity-snoozes-updated";

export type PotentialOpportunitySnoozeSource =
  | "missed_rewards"
  | "welcome_bonus"
  | "idle_cash"
  | "renewal_savings";

export interface PotentialOpportunitySnoozeTarget {
  id: string;
  sourceKey?: string;
  sourceType?: PotentialOpportunitySnoozeSource;
  expiresAt?: string;
}

export interface PotentialOpportunitySnooze {
  id: string;
  sourceKey: string;
  snoozedAt: string;
  resumeAt: string;
}

export interface PotentialOpportunityDisposition {
  id: string;
  sourceKey: string;
  status: "not_relevant";
  recordedAt: string;
  expiresAt: string;
}

let preferenceQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const pending = preferenceQueue.then(operation, operation);
  preferenceQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function cleanIdentity(value: unknown) {
  return String(value || "").trim().slice(0, MAX_IDENTITY_LENGTH);
}

function cleanDate(value: unknown): Date | null {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(String(value || ""));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function strictDateKey(value: unknown): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").slice(0, 10));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day, 12);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function normalizeTarget(target: string | PotentialOpportunitySnoozeTarget) {
  if (typeof target === "string") {
    const id = cleanIdentity(target);
    return { id, sourceKey: id };
  }
  const id = cleanIdentity(target?.id);
  const sourceKey = cleanIdentity(target?.sourceKey) || id;
  return {
    id,
    sourceKey,
    ...(target?.sourceType ? { sourceType: target.sourceType } : {}),
    ...(strictDateKey(target?.expiresAt) ? { expiresAt: strictDateKey(target?.expiresAt) || undefined } : {}),
  };
}

export function getPotentialOpportunitySnoozeDays(sourceType?: PotentialOpportunitySnoozeSource) {
  if (sourceType === "welcome_bonus") return 7;
  if (sourceType === "renewal_savings") return 14;
  return 30;
}

function resumeAtForTarget(
  target: ReturnType<typeof normalizeTarget>,
  reference: Date
) {
  const regularResume = new Date(reference);
  regularResume.setDate(regularResume.getDate() + getPotentialOpportunitySnoozeDays(target.sourceType));
  const regularResumeAt = regularResume.getTime();
  if (!target.expiresAt) {
    return new Date(regularResumeAt);
  }

  const parts = target.expiresAt.split("-");
  const year = Number(parts[0] || 0);
  const month = Number(parts[1] || 0);
  const day = Number(parts[2] || 0);
  const deadlineEnd = new Date(year, month - 1, day + 1, 0, 0, 0, 0).getTime();
  if (!Number.isFinite(deadlineEnd) || deadlineEnd <= reference.getTime()) {
    return new Date(regularResumeAt);
  }

  // Prefer resurfacing at the beginning of the signal's final valid day. This
  // keeps every source's label honest when its evidence expires sooner than
  // the regular source-specific snooze window.
  const preferredLatest = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
  const deadlineBound = deadlineEnd - 60_000;
  const deadlineAwareResumeAt = Math.min(
    regularResumeAt,
    Math.max(reference.getTime() + MINIMUM_SNOOZE_MS, preferredLatest),
    deadlineBound
  );
  return new Date(Math.max(reference.getTime() + 60_000, deadlineAwareResumeAt));
}

export function getPotentialOpportunitySnoozeLabel(
  target: string | PotentialOpportunitySnoozeTarget,
  now?: Date | string
) {
  const normalizedTarget = normalizeTarget(target);
  const reference = nowDate(now);
  const snoozeDays = getPotentialOpportunitySnoozeDays(normalizedTarget.sourceType);
  const regularResume = new Date(reference);
  regularResume.setDate(regularResume.getDate() + snoozeDays);
  const actualResume = resumeAtForTarget(normalizedTarget, reference);

  if (actualResume.getTime() >= regularResume.getTime() - 60_000) {
    return `Remind Me in ${snoozeDays} Days`;
  }
  if (
    actualResume.getFullYear() === reference.getFullYear() &&
    actualResume.getMonth() === reference.getMonth() &&
    actualResume.getDate() === reference.getDate()
  ) {
    return "Remind Me Later Today";
  }
  const includeYear = actualResume.getFullYear() !== reference.getFullYear();
  const returnDate = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
  }).format(actualResume);
  return `Remind Me on ${returnDate}`;
}

function nowDate(value?: Date | string): Date {
  return cleanDate(value) || new Date();
}

function storedIdentity(value: unknown): string | null {
  if (typeof value !== "string" || value !== value.trim()) return null;
  return value.length > 0 && value.length <= MAX_IDENTITY_LENGTH ? value : null;
}

function storedDate(value: unknown): Date | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return null;
  return cleanDate(value);
}

function normalizeSnoozes(
  raw: unknown,
  now: Date,
  allowCapacityEviction = false
): PotentialOpportunitySnooze[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_SNOOZE_CANDIDATES) {
    throw new Error("Potential opportunity snooze format is unsupported or corrupt.");
  }
  const latestBySourceKey = new Map<string, PotentialOpportunitySnooze>();
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new Error("Potential opportunity snooze format is unsupported or corrupt.");
    }
    const record = candidate as Record<string, unknown>;
    const id = storedIdentity(record.id);
    const sourceKey = record.sourceKey === undefined
      ? id
      : storedIdentity(record.sourceKey);
    const snoozedAt = storedDate(record.snoozedAt);
    const resumeAt = storedDate(record.resumeAt);
    if (!id || !sourceKey || !snoozedAt || !resumeAt) {
      throw new Error("Potential opportunity snooze format is unsupported or corrupt.");
    }
    const snoozedAtMs = snoozedAt.getTime();
    const resumeAtMs = resumeAt.getTime();
    if (
      snoozedAtMs > now.getTime() + MAX_SNOOZE_CLOCK_SKEW_MS ||
      resumeAtMs <= snoozedAtMs ||
      resumeAtMs - snoozedAtMs > MAX_SNOOZE_SPAN_MS
    ) {
      throw new Error("Potential opportunity snooze format is unsupported or corrupt.");
    }
    if (resumeAtMs <= now.getTime()) continue;

    const normalized = {
      id,
      sourceKey,
      snoozedAt: snoozedAt.toISOString(),
      resumeAt: resumeAt.toISOString(),
    };
    const existing = latestBySourceKey.get(sourceKey);
    if (!existing || existing.resumeAt < normalized.resumeAt) {
      latestBySourceKey.set(sourceKey, normalized);
    }
  }
  const normalized = [...latestBySourceKey.values()]
    .sort((left, right) => right.snoozedAt.localeCompare(left.snoozedAt) || left.sourceKey.localeCompare(right.sourceKey));
  if (!allowCapacityEviction && normalized.length > MAX_SNOOZES) {
    throw new Error("Potential opportunity snooze format is unsupported or corrupt.");
  }
  return normalized.slice(0, MAX_SNOOZES);
}

function emitSnoozesUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(POTENTIAL_OPPORTUNITY_SNOOZES_UPDATED_EVENT));
  }
}

async function persistSnoozes(records: PotentialOpportunitySnooze[], emit = true) {
  const saved = await db.set(SNOOZES_KEY, records);
  if (saved === false) throw new Error("Potential opportunity snooze could not be saved.");
  if (JSON.stringify(await db.get(SNOOZES_KEY)) !== JSON.stringify(records)) {
    throw new Error("Potential opportunity snooze could not be verified.");
  }
  if (emit) emitSnoozesUpdated();
}

function normalizeDispositions(
  raw: unknown,
  now: Date,
  allowCapacityEviction = false
): PotentialOpportunityDisposition[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_NOT_RELEVANT_CANDIDATES) {
    throw new Error("Potential opportunity disposition format is unsupported or corrupt.");
  }
  const latestById = new Map<string, PotentialOpportunityDisposition>();
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new Error("Potential opportunity disposition format is unsupported or corrupt.");
    }
    const record = candidate as Record<string, unknown>;
    const id = storedIdentity(record.id);
    const sourceKey = storedIdentity(record.sourceKey);
    const recordedAt = storedDate(record.recordedAt);
    const expiresAt = storedDate(record.expiresAt);
    if (
      !id ||
      !sourceKey ||
      record.status !== "not_relevant" ||
      !recordedAt ||
      !expiresAt
    ) {
      throw new Error("Potential opportunity disposition format is unsupported or corrupt.");
    }
    const recordedAtMs = recordedAt.getTime();
    const expiresAtMs = expiresAt.getTime();
    if (
      recordedAtMs > now.getTime() + MAX_SNOOZE_CLOCK_SKEW_MS ||
      expiresAtMs <= recordedAtMs ||
      expiresAtMs - recordedAtMs > NOT_RELEVANT_LIFETIME_MS
    ) {
      throw new Error("Potential opportunity disposition format is unsupported or corrupt.");
    }
    if (expiresAtMs <= now.getTime()) continue;

    const normalized: PotentialOpportunityDisposition = {
      id,
      sourceKey,
      status: "not_relevant",
      recordedAt: recordedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
    const existing = latestById.get(id);
    if (!existing || existing.recordedAt < normalized.recordedAt) latestById.set(id, normalized);
  }
  const normalized = [...latestById.values()]
    .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt) || left.id.localeCompare(right.id));
  if (!allowCapacityEviction && normalized.length > MAX_NOT_RELEVANT_RECORDS) {
    throw new Error("Potential opportunity disposition format is unsupported or corrupt.");
  }
  return normalized.slice(0, MAX_NOT_RELEVANT_RECORDS);
}

async function persistDispositions(records: PotentialOpportunityDisposition[], emit = true) {
  const saved = await db.set(NOT_RELEVANT_KEY, records);
  if (saved !== true) throw new Error("Potential opportunity disposition could not be saved.");
  if (JSON.stringify(await db.get(NOT_RELEVANT_KEY)) !== JSON.stringify(records)) {
    throw new Error("Potential opportunity disposition could not be verified.");
  }
  if (emit) emitSnoozesUpdated();
}

async function readDispositions(now: Date) {
  const raw = await db.get(NOT_RELEVANT_KEY);
  const normalized = normalizeDispositions(raw, now);
  if (raw !== null && raw !== undefined && JSON.stringify(normalized) !== JSON.stringify(raw)) {
    await persistDispositions(normalized, false);
  }
  return normalized;
}

async function clearLegacyPreferences() {
  await Promise.allSettled([
    db.del(LEGACY_DISMISSALS_KEY),
    db.del(LEGACY_SUPPRESSIONS_KEY),
  ]);
}

async function readSnoozes(now: Date): Promise<PotentialOpportunitySnooze[]> {
  const raw = await db.get(SNOOZES_KEY);
  if (raw === null || raw === undefined) {
    // Undated legacy IDs cannot be expired or scoped safely. Treat them as
    // expired during migration instead of preserving a permanent hidden state.
    await clearLegacyPreferences();
    return [];
  }
  const normalized = normalizeSnoozes(raw, now);
  if (JSON.stringify(normalized) !== JSON.stringify(raw)) {
    await persistSnoozes(normalized, false);
  }
  return normalized;
}

export function loadPotentialOpportunitySnoozes(now?: Date | string): Promise<PotentialOpportunitySnooze[]> {
  const reference = nowDate(now);
  return enqueue(() => readSnoozes(reference));
}

export function loadPotentialOpportunityDispositions(now?: Date | string): Promise<PotentialOpportunityDisposition[]> {
  const reference = nowDate(now);
  return enqueue(() => readDispositions(reference));
}

export async function loadDismissedPotentialOpportunityIds(now?: Date | string): Promise<string[]> {
  return (await loadPotentialOpportunitySnoozes(now)).map((record) => record.id);
}

export function dismissPotentialOpportunity(
  target: string | PotentialOpportunitySnoozeTarget,
  now?: Date | string
): Promise<PotentialOpportunitySnooze[]> {
  const normalizedTarget = normalizeTarget(target);
  const reference = nowDate(now);
  return enqueue(async () => {
    const existing = await readSnoozes(reference);
    if (!normalizedTarget.id || !normalizedTarget.sourceKey) return existing;
    const snoozedAt = reference.toISOString();
    const resumeAt = resumeAtForTarget(normalizedTarget, reference).toISOString();
    const next = normalizeSnoozes(
      [
        { id: normalizedTarget.id, sourceKey: normalizedTarget.sourceKey, snoozedAt, resumeAt },
        ...existing.filter((record) => record.sourceKey !== normalizedTarget.sourceKey),
      ],
      reference,
      true
    );
    await persistSnoozes(next);
    return next;
  });
}

export function restoreDismissedPotentialOpportunities(): Promise<PotentialOpportunitySnooze[]> {
  return enqueue(async () => {
    await persistSnoozes([]);
    return [];
  });
}

export function restoreDismissedPotentialOpportunity(
  target: string | Pick<PotentialOpportunitySnoozeTarget, "id" | "sourceKey">,
  now?: Date | string
): Promise<PotentialOpportunitySnooze[]> {
  const normalizedTarget = normalizeTarget(target);
  const reference = nowDate(now);
  return enqueue(async () => {
    const existing = await readSnoozes(reference);
    if (!normalizedTarget.id && !normalizedTarget.sourceKey) return existing;
    const next = existing.filter(
      (record) => record.id !== normalizedTarget.id && record.sourceKey !== normalizedTarget.sourceKey
    );
    if (next.length === existing.length) return existing;
    await persistSnoozes(next);
    return next;
  });
}

export function markPotentialOpportunityNotRelevant(
  target: string | PotentialOpportunitySnoozeTarget,
  now?: Date | string
): Promise<PotentialOpportunityDisposition[]> {
  const normalizedTarget = normalizeTarget(target);
  const reference = nowDate(now);
  return enqueue(async () => {
    const existing = await readDispositions(reference);
    if (!normalizedTarget.id || !normalizedTarget.sourceKey) return existing;
    const recordedAt = reference.toISOString();
    const expiresAt = new Date(reference.getTime() + NOT_RELEVANT_LIFETIME_MS).toISOString();
    const next = normalizeDispositions([
      {
        id: normalizedTarget.id,
        sourceKey: normalizedTarget.sourceKey,
        status: "not_relevant",
        recordedAt,
        expiresAt,
      },
      ...existing.filter((record) => record.id !== normalizedTarget.id),
    ], reference, true);
    await persistDispositions(next);
    return next;
  });
}

export function restoreNotRelevantPotentialOpportunity(
  target: string | Pick<PotentialOpportunitySnoozeTarget, "id" | "sourceKey">,
  now?: Date | string
): Promise<PotentialOpportunityDisposition[]> {
  const normalizedTarget = normalizeTarget(target);
  const reference = nowDate(now);
  return enqueue(async () => {
    const existing = await readDispositions(reference);
    const next = existing.filter((record) => record.id !== normalizedTarget.id);
    if (next.length === existing.length) return existing;
    await persistDispositions(next);
    return next;
  });
}

export function restoreNotRelevantPotentialOpportunities(): Promise<PotentialOpportunityDisposition[]> {
  return enqueue(async () => {
    await persistDispositions([]);
    return [];
  });
}

export function resetPotentialOpportunityPreferences(): Promise<void> {
  return enqueue(async () => {
    await Promise.all(POTENTIAL_OPPORTUNITY_PREFERENCE_KEYS.map((key) => db.del(key)));
    const remainingValues = await Promise.all(
      POTENTIAL_OPPORTUNITY_PREFERENCE_KEYS.map((key) => db.get(key))
    );
    if (remainingValues.some((value) => value !== null && value !== undefined)) {
      throw new Error("Potential opportunity preferences could not be cleared.");
    }
    emitSnoozesUpdated();
  });
}
