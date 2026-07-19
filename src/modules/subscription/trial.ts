import { fetchJson } from "../api.js";
import { trackFunnel, trackRepeatableFunnel } from "../funnelAnalytics.js";
import { refreshRevenueCatCustomerInfo } from "./revenueCatCustomerInfo.js";
import { getSecretStorageStatus } from "../secureStore.js";
import { db } from "../utils.js";
import type { ValueProofComponent, ValueProofResult } from "../valueProof/model.js";

export const TRIAL_LIFECYCLE_KEY = "trial-lifecycle-local-v1";
export const TRIAL_DEFERRED_KEY = "trial-offer-deferred-v1";
export const TRIAL_DEFERRED_DISMISSED_KEY = "trial-offer-deferred-dismissed-v1";
export const TRIAL_LENGTH_DAYS = 7;
const DEFINITIVE_INELIGIBILITY_REASONS = new Set(["already_claimed", "existing_pro_history"]);
const DAY_MS = 24 * 60 * 60 * 1000;
const PRO_ENTITLEMENT_ID = "Catalyst Cash Pro";

type TrialStatus = "never" | "active" | "expired" | "paid_pro";

export interface TrialState {
  status: TrialStatus;
  daysRemaining: number;
  expiresAt: string | null;
}

export interface TrialProofSnapshot {
  totalFoundCents: number;
  missedRewardsCents: number;
  renewalSavingsCents: number;
  auditCount: number;
}

export interface TrialLifecycleRecord {
  startedAt: string;
  expiresAt: string;
  startProof: TrialProofSnapshot;
  expiredAt?: string | null;
  convertedAt?: string | null;
  valueNotificationAt?: string | null;
  winbackScheduledAt?: string | null;
  expiryPromptShownAt?: string | null;
  exposureId?: string;
}

export interface TrialOfferDeferredRecord {
  deferredAt: string;
  source: string;
  exposureId?: string;
}

type CustomerInfo = Record<string, unknown> | null | undefined;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseDate(value: unknown) {
  const time = Date.parse(String(value || ""));
  return Number.isFinite(time) ? time : null;
}

function getEntitlementMaps(customerInfo: CustomerInfo) {
  const entitlements = asRecord(asRecord(customerInfo)?.entitlements);
  return {
    active: asRecord(entitlements?.active) || {},
    all: asRecord(entitlements?.all) || {},
  };
}

function getProEntitlement(map: Record<string, unknown>) {
  return asRecord(map[PRO_ENTITLEMENT_ID]);
}

function isPromotionalEntitlement(entitlement: Record<string, unknown> | null) {
  if (!entitlement) return false;
  const productId = String(entitlement.productIdentifier || entitlement.product_identifier || "").toLowerCase();
  const store = String(entitlement.store || "").toLowerCase();
  const periodType = String(entitlement.periodType || entitlement.period_type || "").toLowerCase();
  return productId.startsWith("rc_promo_") || store === "promotional" || periodType === "promotional";
}

function getExpiration(entitlement: Record<string, unknown> | null) {
  const value = entitlement?.expirationDate || entitlement?.expiration_date || null;
  const time = parseDate(value);
  return time == null ? null : { time, iso: new Date(time).toISOString() };
}

export function getTrialStateFromCustomerInfo(customerInfo: CustomerInfo, now = new Date()): TrialState {
  const { active, all } = getEntitlementMaps(customerInfo);
  const activePro = getProEntitlement(active);
  const allPro = getProEntitlement(all) || activePro;
  const activeExpiration = getExpiration(activePro);

  if (activePro && !isPromotionalEntitlement(activePro)) {
    return { status: "paid_pro", daysRemaining: 0, expiresAt: activeExpiration?.iso || null };
  }
  if (activePro && isPromotionalEntitlement(activePro) && activeExpiration && activeExpiration.time > now.getTime()) {
    return {
      status: "active",
      daysRemaining: Math.max(1, Math.ceil((activeExpiration.time - now.getTime()) / DAY_MS)),
      expiresAt: activeExpiration.iso,
    };
  }
  if (allPro && !isPromotionalEntitlement(allPro)) {
    return { status: "paid_pro", daysRemaining: 0, expiresAt: getExpiration(allPro)?.iso || null };
  }
  if (allPro && isPromotionalEntitlement(allPro)) {
    return { status: "expired", daysRemaining: 0, expiresAt: getExpiration(allPro)?.iso || null };
  }
  return { status: "never", daysRemaining: 0, expiresAt: null };
}

function getComponentCents(result: ValueProofResult | null | undefined, component: ValueProofComponent, field: "foundCents" | "missedCents") {
  const summary = result?.components?.find((item) => item.component === component);
  return Math.max(0, Math.round(Number(summary?.[field]) || 0));
}

export async function captureTrialProofSnapshot(valueProof?: ValueProofResult | null): Promise<TrialProofSnapshot> {
  const history = await db.get("audit-history").catch(() => []);
  return {
    totalFoundCents: Math.max(0, Math.round(Number(valueProof?.totalFoundCents) || 0)),
    missedRewardsCents: getComponentCents(valueProof, "missed_rewards", "missedCents"),
    renewalSavingsCents: getComponentCents(valueProof, "renewal_savings", "foundCents"),
    auditCount: Array.isArray(history) ? history.length : 0,
  };
}

export async function readTrialLifecycle(): Promise<TrialLifecycleRecord | null> {
  const value = await db.get(TRIAL_LIFECYCLE_KEY).catch(() => null);
  return asRecord(value) as unknown as TrialLifecycleRecord | null;
}

async function canUseProtectedTrialService() {
  const status = await getSecretStorageStatus().catch(() => null);
  return status?.canPersistSecrets === true;
}

async function writeTrialLifecycle(record: TrialLifecycleRecord) {
  await db.set(TRIAL_LIFECYCLE_KEY, record);
  return record;
}

export async function getOptimisticTrialOfferEligibility() {
  const [customerInfo, lifecycle, protectedIdentityAvailable] = await Promise.all([
    refreshRevenueCatCustomerInfo().catch(() => null),
    readTrialLifecycle(),
    canUseProtectedTrialService(),
  ]);
  const state = getTrialStateFromCustomerInfo(customerInfo);
  return {
    eligible: protectedIdentityAvailable && state.status === "never" && !lifecycle,
    reason: protectedIdentityAvailable ? null : "protected_identity_unavailable",
    state,
    lifecycle,
  };
}

export function isDefinitiveTrialIneligibility(result: { eligible?: unknown; reason?: unknown } | null | undefined) {
  return result?.eligible === false && DEFINITIVE_INELIGIBILITY_REASONS.has(String(result.reason || ""));
}

export async function readTrialOfferDeferral(): Promise<TrialOfferDeferredRecord | null> {
  const value = await db.get(TRIAL_DEFERRED_KEY).catch(() => null);
  return asRecord(value) as unknown as TrialOfferDeferredRecord | null;
}

export async function deferTrialOffer(source: string, exposureId?: string) {
  const record = { deferredAt: new Date().toISOString(), source, ...(exposureId ? { exposureId } : {}) };
  await db.set(TRIAL_DEFERRED_KEY, record);
  await trackRepeatableFunnel("trial_offer_deferred", { source, ...(exposureId ? { exposureId } : {}) });
  return record;
}

export async function getDeferredTrialOfferState() {
  const [deferred, dismissed, customerInfo, lifecycle] = await Promise.all([
    readTrialOfferDeferral(),
    db.get(TRIAL_DEFERRED_DISMISSED_KEY).catch(() => null),
    refreshRevenueCatCustomerInfo().catch(() => null),
    readTrialLifecycle(),
  ]);
  const state = getTrialStateFromCustomerInfo(customerInfo);
  return {
    visible: Boolean(deferred) && !lifecycle && state.status === "never",
    deferred,
    dismissed: Boolean(dismissed),
    lifecycle,
    state,
  };
}

export async function dismissDeferredTrialOffer() {
  await db.set(TRIAL_DEFERRED_DISMISSED_KEY, { dismissedAt: new Date().toISOString() });
}

export async function markTrialExpiryPromptShown() {
  const lifecycle = await readTrialLifecycle();
  if (!lifecycle?.expiredAt || lifecycle.expiryPromptShownAt) return false;
  await writeTrialLifecycle({ ...lifecycle, expiryPromptShownAt: new Date().toISOString() });
  return true;
}

export const TRIAL_CLAIM_CELEBRATION_KEY = "trial-claim-celebration-v1";
export const TRIAL_CLAIM_CELEBRATION_EVENT = "catalyst-trial-claim-celebration";

export async function markTrialClaimCelebrationPending() {
  const record = { claimedAt: new Date().toISOString() };
  await db.set(TRIAL_CLAIM_CELEBRATION_KEY, record);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TRIAL_CLAIM_CELEBRATION_EVENT));
  }
  return record;
}

export async function consumeTrialClaimCelebration(): Promise<{ claimedAt?: string } | null> {
  const value = asRecord(await db.get(TRIAL_CLAIM_CELEBRATION_KEY).catch(() => null));
  if (!value) return null;
  await db.set(TRIAL_CLAIM_CELEBRATION_KEY, null).catch(() => null);
  return value as { claimedAt?: string };
}

export async function getTrialEligibility() {
  const [customerInfo, protectedIdentityAvailable] = await Promise.all([
    refreshRevenueCatCustomerInfo(),
    canUseProtectedTrialService(),
  ]);
  const state = getTrialStateFromCustomerInfo(customerInfo);
  if (!protectedIdentityAvailable) {
    return { eligible: false, reason: "protected_identity_unavailable", state };
  }
  if (state.status !== "never") return { eligible: false, reason: state.status, state };
  const response = await fetchJson("/api/trial/start", {
    method: "POST",
    body: JSON.stringify({ action: "status" }),
  });
  return { eligible: response?.eligible === true, reason: response?.reason || null, state };
}

export async function trackTrialOfferSeen(source: string, exposureId?: string) {
  return trackRepeatableFunnel("trial_offer_seen", { source, ...(exposureId ? { exposureId } : {}) });
}

export async function startTrial({ source, valueProof, exposureId }: { source: string; valueProof?: ValueProofResult | null; exposureId?: string }) {
  if (!(await canUseProtectedTrialService())) {
    return { started: false, reason: "protected_identity_unavailable" };
  }
  const startProof = await captureTrialProofSnapshot(valueProof);
  const response = await fetchJson("/api/trial/start", {
    method: "POST",
    body: JSON.stringify({ action: "start" }),
  });
  if (!response?.started) return { started: false, reason: response?.reason || "ineligible" };

  const customerInfo = await refreshRevenueCatCustomerInfo();
  const state = getTrialStateFromCustomerInfo(customerInfo);
  const expiresAt = state.expiresAt || String(response.trialEndsAt || "");
  if (!expiresAt) return { started: false, reason: "entitlement_refresh_pending" };
  await writeTrialLifecycle({
    startedAt: new Date().toISOString(),
    expiresAt,
    startProof,
    ...(exposureId ? { exposureId } : {}),
  });
  await trackFunnel("trial_started", { source, purchasePath: "trial", ...(exposureId ? { exposureId } : {}) });
  return { started: true, state: state.status === "active" ? state : { ...state, expiresAt } };
}

async function syncTrialLifecycleOnce(customerInfo: CustomerInfo, valueProof?: ValueProofResult | null) {
  const state = getTrialStateFromCustomerInfo(customerInfo);
  let lifecycle = await readTrialLifecycle();

  if (state.status === "active" && state.expiresAt && !lifecycle) {
    const startProof = await captureTrialProofSnapshot(valueProof);
    lifecycle = await readTrialLifecycle();
    if (!lifecycle) {
      lifecycle = await writeTrialLifecycle({
        startedAt: new Date().toISOString(),
        expiresAt: state.expiresAt,
        startProof,
      });
    }
  }
  if (state.status === "expired" && lifecycle && !lifecycle.expiredAt) {
    const expiredAt = new Date().toISOString();
    lifecycle = await writeTrialLifecycle({ ...lifecycle, expiredAt });
    await trackFunnel("trial_expired", { source: "revenuecat_refresh", purchasePath: "trial", ...(lifecycle.exposureId ? { exposureId: lifecycle.exposureId } : {}) });
    const { scheduleTrialExpiryWinback } = await import("../winbackNotifications.js");
    const scheduled = await scheduleTrialExpiryWinback({ expiredAt }).catch(() => false);
    if (scheduled) lifecycle = await writeTrialLifecycle({ ...lifecycle, winbackScheduledAt: expiredAt });
  }
  if (state.status === "paid_pro" && lifecycle && !lifecycle.convertedAt) {
    const convertedAt = new Date().toISOString();
    lifecycle = await writeTrialLifecycle({ ...lifecycle, convertedAt });
    await trackFunnel("trial_converted", { source: lifecycle.expiredAt ? "post_trial" : "during_trial", purchasePath: "trial", ...(lifecycle.exposureId ? { exposureId: lifecycle.exposureId } : {}) });
  }
  return { state, lifecycle };
}

let trialLifecycleSyncQueue: Promise<void> = Promise.resolve();

export function syncTrialLifecycle(customerInfo: CustomerInfo, valueProof?: ValueProofResult | null) {
  const run = trialLifecycleSyncQueue.then(() => syncTrialLifecycleOnce(customerInfo, valueProof));
  trialLifecycleSyncQueue = run.then(() => undefined, () => undefined);
  return run;
}

export async function markTrialValueNotificationSent() {
  const lifecycle = await readTrialLifecycle();
  if (!lifecycle || lifecycle.valueNotificationAt) return false;
  const valueNotificationAt = new Date().toISOString();
  await writeTrialLifecycle({ ...lifecycle, valueNotificationAt });
  await trackFunnel("trial_value_notification", { source: "local_notification", purchasePath: "trial", ...(lifecycle.exposureId ? { exposureId: lifecycle.exposureId } : {}) });
  return true;
}

export async function trackTrialConversion(source: string) {
  const lifecycle = await readTrialLifecycle();
  if (!lifecycle) return false;
  if (!lifecycle.convertedAt) {
    await writeTrialLifecycle({ ...lifecycle, convertedAt: new Date().toISOString() });
  }
  return trackFunnel("trial_converted", { source, purchasePath: "trial", ...(lifecycle.exposureId ? { exposureId: lifecycle.exposureId } : {}) });
}

export async function getTrialPeriodProof(valueProof: ValueProofResult | null | undefined) {
  const lifecycle = await readTrialLifecycle();
  if (!lifecycle?.expiredAt) return null;
  const current = await captureTrialProofSnapshot(valueProof);
  return {
    foundCents: Math.max(0, current.totalFoundCents - lifecycle.startProof.totalFoundCents),
    missedRewardsCents: Math.max(0, current.missedRewardsCents - lifecycle.startProof.missedRewardsCents),
    renewalSavingsCents: Math.max(0, current.renewalSavingsCents - lifecycle.startProof.renewalSavingsCents),
    auditCount: Math.max(0, current.auditCount - lifecycle.startProof.auditCount),
  };
}
