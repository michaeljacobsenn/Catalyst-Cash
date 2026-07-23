import type { AppTab, NavViewState } from "./NavigationContext.js";

const NAVIGATION_HISTORY_SCHEMA_VERSION = 1;
const LEGACY_SESSION_KEY_PREFIX = "catalyst-navigation-state-v1:";
const MAX_IN_MEMORY_STATE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_SERIALIZED_STATE_LENGTH = 32_000;
const MAX_VALUE_DEPTH = 6;
const MAX_IN_MEMORY_VIEW_STATES = 24;
const APP_TABS = new Set<AppTab>([
  "dashboard",
  "cashflow",
  "audit",
  "portfolio",
  "chat",
  "settings",
  "results",
  "history",
  "guide",
  "input",
]);

export interface NavigationHistoryEntryV1 {
  schemaVersion: 1;
  tab: AppTab;
  viewingTs: string | number | null;
  viewStateKey?: string;
  overlaySourceTab?: AppTab;
  overlayBaseTab?: AppTab;
}

interface NavigationHistoryEntryOptions {
  now?: number;
  overlaySourceTab?: AppTab | null;
  overlayBaseTab?: AppTab | null;
}

interface InMemoryNavigationViewState {
  createdAt: number;
  state: Record<string, unknown>;
}

const inMemoryViewStates = new Map<string, InMemoryNavigationViewState>();

function purgeLegacyPersistedViewStates() {
  if (typeof window === "undefined") return;
  try {
    const target = window.sessionStorage;
    const legacyKeys = Array.from({ length: target.length }, (_, index) => target.key(index))
      .filter((key): key is string => Boolean(key?.startsWith(LEGACY_SESSION_KEY_PREFIX)));
    for (const key of legacyKeys) target.removeItem(key);
  } catch {
    // Storage may be unavailable. No new history payloads are written there.
  }
}

function opaqueKey() {
  const generated = globalThis.crypto?.randomUUID?.();
  if (generated) return generated;
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

function sanitizeSerializable(value: unknown, depth = 0): unknown {
  if (depth > MAX_VALUE_DEPTH || value === null) return value === null ? null : undefined;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return value.slice(0, 240);
  if (Array.isArray(value)) {
    return value
      .slice(0, 24)
      .map((item) => sanitizeSerializable(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (!value || typeof value !== "object") return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 48)) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(key)) continue;
    const normalized = sanitizeSerializable(item, depth + 1);
    if (normalized !== undefined) output[key] = normalized;
  }
  return output;
}

function validMemoryKey(value: unknown) {
  const key = String(value || "").trim();
  return /^[A-Za-z0-9-]{8,80}$/.test(key) ? key : "";
}

function pruneInMemoryViewStates(now: number, reserveSlots = 1) {
  const candidates: Array<{ key: string; createdAt: number }> = [];
  for (const [key, entry] of inMemoryViewStates.entries()) {
    if (
      !Number.isFinite(entry.createdAt) ||
      entry.createdAt > now + 5 * 60 * 1000 ||
      now - entry.createdAt > MAX_IN_MEMORY_STATE_AGE_MS
    ) {
      inMemoryViewStates.delete(key);
      continue;
    }
    candidates.push({ key, createdAt: entry.createdAt });
  }
  candidates.sort((left, right) => left.createdAt - right.createdAt || left.key.localeCompare(right.key));
  const retainedLimit = Math.max(0, MAX_IN_MEMORY_VIEW_STATES - reserveSlots);
  for (const candidate of candidates.slice(0, Math.max(0, candidates.length - retainedLimit))) {
    inMemoryViewStates.delete(candidate.key);
  }
}

export function isAppTab(value: unknown): value is AppTab {
  return APP_TABS.has(value as AppTab);
}

export function storeNavigationViewState(
  viewState: NavViewState | null | undefined,
  now = Date.now()
): string | null {
  const key = opaqueKey();
  return storeNavigationViewStateAtKey(key, viewState, now) ? key : null;
}

export function storeNavigationViewStateAtKey(
  viewStateKey: unknown,
  viewState: NavViewState | null | undefined,
  now = Date.now()
): boolean {
  purgeLegacyPersistedViewStates();
  const key = validMemoryKey(viewStateKey);
  if (!key) return false;
  if (!viewState || typeof viewState !== "object") return false;
  try {
    if ("parsed" in viewState || "form" in viewState) return false;
    const state = sanitizeSerializable(viewState);
    if (!state || typeof state !== "object" || Array.isArray(state)) return false;
    const serialized = JSON.stringify(state);
    if (serialized.length > MAX_SERIALIZED_STATE_LENGTH) return false;
    pruneInMemoryViewStates(now);
    inMemoryViewStates.set(key, { createdAt: now, state: state as Record<string, unknown> });
    return true;
  } catch {
    return false;
  }
}

export function restoreNavigationViewState(
  viewStateKey: unknown,
  now = Date.now()
): Record<string, unknown> | null {
  purgeLegacyPersistedViewStates();
  const key = validMemoryKey(viewStateKey);
  if (!key) return null;
  pruneInMemoryViewStates(now, 0);
  const entry = inMemoryViewStates.get(key);
  if (!entry) return null;
  try {
    const state = sanitizeSerializable(entry.state);
    return state && typeof state === "object" && !Array.isArray(state)
      ? state as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function createNavigationHistoryEntry(
  tab: AppTab,
  viewState: NavViewState | null | undefined,
  options: number | NavigationHistoryEntryOptions = Date.now()
): NavigationHistoryEntryV1 {
  const normalizedOptions = typeof options === "number" ? { now: options } : options;
  const now = normalizedOptions.now ?? Date.now();
  const viewStateKey = storeNavigationViewState(viewState, now);
  let viewingTs: string | number | null = null;
  try {
    if (viewState && typeof viewState === "object" && "ts" in viewState) {
      viewingTs = typeof viewState.ts === "string" || typeof viewState.ts === "number" ? viewState.ts : null;
    }
  } catch {
    viewingTs = null;
  }
  return {
    schemaVersion: NAVIGATION_HISTORY_SCHEMA_VERSION,
    tab,
    viewingTs,
    ...(viewStateKey ? { viewStateKey } : {}),
    ...(isAppTab(normalizedOptions.overlaySourceTab) && normalizedOptions.overlaySourceTab !== tab
      ? { overlaySourceTab: normalizedOptions.overlaySourceTab }
      : {}),
    ...(isAppTab(normalizedOptions.overlayBaseTab)
      ? { overlayBaseTab: normalizedOptions.overlayBaseTab }
      : {}),
  };
}

export function parseNavigationHistoryEntry(value: unknown): NavigationHistoryEntryV1 | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!isAppTab(record.tab)) return null;
  if (record.schemaVersion !== undefined && record.schemaVersion !== NAVIGATION_HISTORY_SCHEMA_VERSION) return null;
  const viewStateKey = validMemoryKey(record.viewStateKey);
  const viewingTs = typeof record.viewingTs === "string" || typeof record.viewingTs === "number"
    ? record.viewingTs
    : null;
  const overlaySourceTab = isAppTab(record.overlaySourceTab) && record.overlaySourceTab !== record.tab
    ? record.overlaySourceTab
    : null;
  const overlayBaseTab = isAppTab(record.overlayBaseTab) ? record.overlayBaseTab : null;
  return {
    schemaVersion: NAVIGATION_HISTORY_SCHEMA_VERSION,
    tab: record.tab,
    viewingTs,
    ...(viewStateKey ? { viewStateKey } : {}),
    ...(overlaySourceTab ? { overlaySourceTab } : {}),
    ...(overlayBaseTab ? { overlayBaseTab } : {}),
  };
}

export function resolveNavigationHistoryEntry(value: unknown) {
  const entry = parseNavigationHistoryEntry(value);
  return entry
    ? { ...entry, viewState: restoreNavigationViewState(entry.viewStateKey) }
    : null;
}

export function clearNavigationViewStateMemoryForTesting() {
  inMemoryViewStates.clear();
}

export { MAX_IN_MEMORY_VIEW_STATES, NAVIGATION_HISTORY_SCHEMA_VERSION };
