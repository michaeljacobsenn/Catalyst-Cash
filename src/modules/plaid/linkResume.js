import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { log } from "../logger.js";
import {
  PLAID_OAUTH_REDIRECT_EVENT,
  consumePlaidOAuthRedirectUri,
  emitPlaidTelemetry,
} from "./linkOAuth.js";
import {
  clearPlaidLinkAttempt,
  loadPlaidLinkAttempt,
  resolvePlaidLinkAttemptFreshness,
  updatePlaidLinkAttempt,
} from "./linkAttemptState.js";
import { fetchLinkAttemptStatus } from "./linkToken.js";
import { isPlaidLinkFlowActive, resumePlaidLinkFlow } from "./link.js";
import { defaultPlaidLinkRuntime } from "./linkRuntime.js";

// Orchestrates recovery of a link attempt that outlived its app process: the
// worker's attempt table is consulted first (metadata-only, no Plaid calls),
// then the persisted client record decides between resume, clean retry, and
// silent discard. Resume is always user-confirmed — never a surprise Plaid UI.

const IN_PROGRESS_RECHECK_CAP_MS = 15_000;
const REDIRECT_GRACE_MS = 10_000;

let resumeInFlight = false;
let initialized = false;

function defaultConfirm(message) {
  try {
    return typeof window !== "undefined" && typeof window.confirm === "function"
      ? window.confirm(message)
      : false;
  } catch {
    return false;
  }
}

function safeToast(kind, message) {
  try {
    if (typeof window !== "undefined") window.toast?.[kind]?.(message);
  } catch {
    /* toasts are best-effort */
  }
}

function institutionLabel(record) {
  return record?.institutionName || "your bank";
}

async function reconcileCompletedAttempt(record, itemId, { onReconciled } = {}) {
  await clearPlaidLinkAttempt();
  emitPlaidTelemetry("plaid_link_resume_completed_reconciled", {
    surface: record.surface || "resume",
  });
  try {
    await defaultPlaidLinkRuntime.syncServerPlaidItemInventory();
    defaultPlaidLinkRuntime.scheduleInitialPlaidConnectionSync(itemId);
  } catch (err) {
    void log.warn("plaid", "Post-resume inventory reconcile failed", {
      error: err?.message || err,
    });
  }
  if (onReconciled) onReconciled(itemId);
  else safeToast("success", `${institutionLabel(record)} finished connecting.`);
  return { outcome: "reconciled", itemId };
}

/**
 * Checks for a persisted link attempt and recovers it. Returns an outcome
 * descriptor for tests; UI side effects go through the optional callbacks
 * ({ confirmResume, onReconciled, onRepair }).
 */
export async function maybeResumePersistedPlaidLinkAttempt(options = {}) {
  if (resumeInFlight || isPlaidLinkFlowActive()) return { outcome: "busy" };
  resumeInFlight = true;
  try {
    const record = await loadPlaidLinkAttempt();
    if (!record) return { outcome: "none" };

    const freshness = resolvePlaidLinkAttemptFreshness(record);
    if (freshness === "expired") {
      await clearPlaidLinkAttempt();
      emitPlaidTelemetry("plaid_link_resume_stale_discarded", {
        surface: record.surface || "resume",
      });
      return { outcome: "discarded" };
    }

    const status = await fetchLinkAttemptStatus(record.linkAttemptId);
    if (status.state === "completed" && status.itemId) {
      return await reconcileCompletedAttempt(record, status.itemId, options);
    }
    if (status.state === "in_progress") {
      // The worker is mid-exchange; check back shortly instead of racing it.
      const delay = Math.min(Math.max(Number(status.retryAfterMs) || 5_000, 1_000), IN_PROGRESS_RECHECK_CAP_MS);
      setTimeout(() => {
        void maybeResumePersistedPlaidLinkAttempt(options);
      }, delay);
      return { outcome: "in_progress", retryAfterMs: delay };
    }
    if (status.state === "failed_recently") {
      await clearPlaidLinkAttempt();
      emitPlaidTelemetry("plaid_link_resume_failed_attempt_surfaced", {
        surface: record.surface || "resume",
        errorCode: status.lastErrorCode || undefined,
      });
      if (options.onRepair) {
        options.onRepair({
          lastErrorCode: status.lastErrorCode || null,
          retryAfterMs: status.retryAfterMs || null,
          record,
        });
      } else {
        safeToast("error", `Connecting ${institutionLabel(record)} failed. Try again when you're ready.`);
      }
      return { outcome: "repair", lastErrorCode: status.lastErrorCode || null };
    }

    // absent / claimable / expired server states: recovery is decided by the
    // client record. The worker row's 10-minute TTL is shorter than a slow but
    // legitimate bank OAuth, so a missing/expired row does not veto resume —
    // the exchange claim treats it as claimable.
    const redirectUri = record.pendingRedirectUri || consumePlaidOAuthRedirectUri();
    if (freshness === "resumable" && redirectUri) {
      emitPlaidTelemetry("plaid_link_resume_offered", { surface: record.surface || "resume" });
      const confirm = options.confirmResume || defaultConfirm;
      const accepted = await confirm(
        `Finish connecting ${institutionLabel(record)}? You signed in at your bank but the connection didn't complete.`
      );
      if (!accepted) {
        await clearPlaidLinkAttempt();
        emitPlaidTelemetry("plaid_link_resume_declined", { surface: record.surface || "resume" });
        return { outcome: "declined" };
      }
      emitPlaidTelemetry("plaid_link_resume_accepted", { surface: record.surface || "resume" });
      const connection = await resumePlaidLinkFlow(record, redirectUri, {
        onSuccess: options.onResumedConnection,
      });
      return { outcome: "resumed", connection: connection || null };
    }

    if (freshness === "resumable" && !redirectUri && !options._graceElapsed) {
      // The app may have relaunched moments before the bank's deep link
      // lands. Give it one short grace pass before declaring the handoff
      // dropped; the redirect event resumes immediately if it arrives sooner.
      setTimeout(() => {
        void maybeResumePersistedPlaidLinkAttempt({ ...options, _graceElapsed: true });
      }, REDIRECT_GRACE_MS);
      return { outcome: "waiting_redirect" };
    }

    // No live redirect to resume with: the honest recovery is a clean retry.
    await clearPlaidLinkAttempt();
    emitPlaidTelemetry("plaid_link_resume_clean_retry_offered", {
      surface: record.surface || "resume",
    });
    if (options.onRepair) {
      options.onRepair({ lastErrorCode: null, retryAfterMs: null, record, cleanRetry: true });
    } else {
      safeToast(
        "info",
        `The sign-in with ${institutionLabel(record)} didn't finish. Nothing was connected — you can start again from Portfolio or Settings.`
      );
    }
    return { outcome: "clean_retry" };
  } catch (err) {
    void log.warn("plaid", "Plaid link resume pass failed", { error: err?.message || err });
    return { outcome: "error" };
  } finally {
    resumeInFlight = false;
  }
}

/**
 * Wire resume into app lifecycle. The global deep-link router
 * (useAppShellRuntime.useDeepLinkRouting) already captures Plaid OAuth
 * redirects — including cold-start launch URLs — into linkOAuth's pending
 * slot and fires PLAID_OAUTH_REDIRECT_EVENT, so this only needs to listen for
 * that event, foregrounding, and run one pass at boot.
 */
export function initPlaidLinkResume(options = {}) {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  window.addEventListener(PLAID_OAUTH_REDIRECT_EVENT, (event) => {
    if (isPlaidLinkFlowActive()) return; // in-session flow consumes it itself
    const url = event?.detail?.url;
    void (async () => {
      if (url) await updatePlaidLinkAttempt({ pendingRedirectUri: url }).catch(() => {});
      await maybeResumePersistedPlaidLinkAttempt(options);
    })();
  });

  try {
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener("appStateChange", (state) => {
        if (state?.isActive) {
          void maybeResumePersistedPlaidLinkAttempt(options);
        }
      }).catch(() => {});
    }
  } catch {
    /* web/test environments have no native app-state events */
  }

  void maybeResumePersistedPlaidLinkAttempt(options);
}

export function resetPlaidLinkResumeForTests() {
  initialized = false;
  resumeInFlight = false;
}
