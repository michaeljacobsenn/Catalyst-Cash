import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { log } from "../logger.js";
import { getSubscriptionState, INSTITUTION_LIMITS, isGatingEnforced } from "../subscription.js";
import { beginExternalFlow } from "../externalFlowGuard.js";
import { createLinkToken } from "./linkToken.js";
import {
  PLAID_OAUTH_REDIRECT_EVENT,
  bucketPlaidAccountCount,
  capturePlaidOAuthRedirect,
  clearPendingPlaidOAuthRedirectUriIfMatches,
  consumePlaidOAuthRedirectUri,
  emitPlaidTelemetry,
  getPlaidInstitutionId,
  getPlaidLinkErrorField,
  isKnownPlaidLinkIssue,
  isPlaidOAuthRedirectUri,
  normalizePlaidLinkExitError,
  peekPlaidOAuthRedirectUri,
} from "./linkOAuth.js";
import {
  clearPlaidLinkAttempt,
  savePlaidLinkAttempt,
  updatePlaidLinkAttempt,
} from "./linkAttemptState.js";
import {
  withPlaidTimeout,
} from "./syncBackend.js";
import { defaultPlaidLinkRuntime } from "./linkRuntime.js";

let plaidLinkRuntime = {
  ...defaultPlaidLinkRuntime,
};

export function configurePlaidLinkRuntime(overrides = {}) {
  plaidLinkRuntime = {
    ...plaidLinkRuntime,
    ...Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => typeof value === "function")
    ),
  };
}

const PLAID_LINK_UI_TIMEOUT_MS = 600_000; // 10 minutes
const PLAID_OAUTH_HANDOFF_TIMEOUT_MS = 90_000;
const PLAID_OAUTH_RETURN_GRACE_MS = 12_000;
let activePlaidLinkPromise = null;

export function getPlaidLinkRuntime() {
  return plaidLinkRuntime;
}

/**
 * Step 2: Open the Plaid Link UI.
 * This loads the Plaid Link SDK dynamically (only when needed).
 * Returns the public_token and metadata from the Link session.
 */
export async function openPlaidLink(options = {}) {
  if (activePlaidLinkPromise) {
    void log.info("plaid", "Reusing active Link flow");
    return activePlaidLinkPromise;
  }

  const endPlaidExternalFlow = beginExternalFlow();
  activePlaidLinkPromise = withPlaidTimeout(async () => {
    const { skipLimit = false, replaceItemId = null, resume = null } = options;

    const inventoryState = await plaidLinkRuntime.syncServerPlaidItemInventory();
    const conns = inventoryState.connections;
    const reconnect = Boolean(replaceItemId);
    const surface = options.surface || (reconnect ? "reconnect" : "plaid_link");
    const existingConnectionCount = Math.max(conns.length, inventoryState.serverItemCount || 0);
    let subState = null;
    try {
      subState = await getSubscriptionState();
    } catch (err) {
      void log.warn("plaid", "Subscription state unavailable:", err?.message || err);
    }
    const tierId = subState?.tier || "free";

    // Resumed flows already passed the limit check when the attempt started.
    if (!skipLimit && !resume) {
      const limit = INSTITUTION_LIMITS[tierId] || INSTITUTION_LIMITS.free;

      const countedConnections = existingConnectionCount;
      if (isGatingEnforced() && countedConnections >= limit) {
        emitPlaidTelemetry("plaid_limit_blocked", {
          tier: tierId,
          limit,
          existingConnectionCount: countedConnections,
          source: "client",
          surface,
        });
        const hiddenText = inventoryState.hiddenItemCount > 0
          ? ` ${inventoryState.hiddenItemCount} hidden bank connection${inventoryState.hiddenItemCount === 1 ? "" : "s"} were restored to the repair list. Repair or remove one before linking another bank.`
          : "";
        throw new Error(`Institution limit reached. Your ${tierId === "pro" ? "Pro" : "Free"} plan allows up to ${limit} bank connections.${hiddenText}`);
      }
    }

    // Dynamically load Plaid Link SDK if not already loaded
    if (!window.Plaid) {
      void log.info("plaid", "Loading Plaid Link SDK from CDN...");
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
        
        const timer = setTimeout(() => {
          reject(new Error("Plaid Link SDK failed to load within 10 seconds. Please disable content blockers or adblockers and try again."));
        }, 10000);

        script.onload = () => {
          clearTimeout(timer);
          void log.info("plaid", "SDK script loaded");
          resolve();
        };
        script.onerror = e => {
          clearTimeout(timer);
          void log.error("plaid", "SDK script FAILED to load", { error: e });
          reject(new Error("Failed to load Plaid Link SDK. Check network connectivity."));
        };
        document.head.appendChild(script);
      });
    }
    if (!window.Plaid) {
      throw new Error("Plaid Link SDK loaded but window.Plaid is undefined");
    }

    let linkToken;
    if (resume?.linkToken) {
      // Plaid requires re-initializing Link with the SAME token to finish an
      // interrupted OAuth handoff, so resume skips token creation entirely.
      linkToken = resume.linkToken;
      void log.info("plaid", "Resuming Link with persisted token");
    } else {
      void log.info("plaid", "Creating link token...");
      try {
        linkToken = await createLinkToken({ replaceItemId, linkAttemptId: options.linkAttemptId });
        void log.info("plaid", "Link token obtained:", linkToken ? "OK" : "EMPTY");
      } catch (e) {
        if (!e?.status) {
          void log.warn("plaid", "Could not create Plaid Link token", {
            retryable: Boolean(e?.retryable),
            error: e?.message || e,
          });
        }
        throw e;
      }
      if (options.linkAttemptId && linkToken) {
        // Persistence is best-effort recovery state and must never block linking.
        try {
          await savePlaidLinkAttempt({
            linkAttemptId: options.linkAttemptId,
            linkToken,
            mode: reconnect ? "reconnect" : "new",
            replaceItemId,
            surface,
            phase: "started",
            createdAt: Date.now(),
          });
        } catch (persistErr) {
          void log.warn("plaid", "Could not persist link attempt state", {
            error: persistErr?.message || persistErr,
          });
        }
      }
    }

    emitPlaidTelemetry("plaid_link_started", {
      tier: tierId,
      surface,
      reconnect,
      existingConnectionCount,
    });

    return new Promise((resolve, reject) => {
      void log.info("plaid", "Creating Plaid.create handler...");
      let settled = false;
      let timeoutId = null;
      let oauthTimeoutId = null;
      let oauthReturnTimeoutId = null;
      let oauthInProgress = false;
      let handler = null;
      let nativeUrlHandle = null;
      let nativeStateHandle = null;
      let resumedRedirectUri = null;
      let latestEventMetadata = null;
      const incompleteOAuthMessage =
        "Bank connection did not finish. Return to Catalyst Cash and try again when your bank is ready.";
      const clearOAuthTimers = () => {
        if (oauthTimeoutId) {
          clearTimeout(oauthTimeoutId);
          oauthTimeoutId = null;
        }
        if (oauthReturnTimeoutId) {
          clearTimeout(oauthReturnTimeoutId);
          oauthReturnTimeoutId = null;
        }
      };
      const cleanup = () => {
        window.removeEventListener(PLAID_OAUTH_REDIRECT_EVENT, handleOAuthRedirect);
        if (nativeUrlHandle?.remove) {
          void nativeUrlHandle.remove().catch(() => {});
        }
        if (nativeStateHandle?.remove) {
          void nativeStateHandle.remove().catch(() => {});
        }
      };
      const finish = (fn) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        clearOAuthTimers();
        cleanup();
        fn();
      };
      const clearAttemptRecord = () => {
        if (!options.linkAttemptId) return;
        void clearPlaidLinkAttempt().catch(() => {});
      };
      const rejectIncompleteOAuth = (message = incompleteOAuthMessage) => {
        try {
          handler?.exit?.({ force: true });
        } catch {
          /* best-effort close */
        }
        // The persisted attempt record deliberately survives this rejection:
        // the bank's deep link may still arrive after the in-session timers
        // gave up, and the resume flow can then finish the handoff.
        finish(() => {
          const error = new Error(message);
          error.oauthIncomplete = true;
          reject(error);
        });
      };
      const startOAuthHandoffTimer = () => {
        if (oauthTimeoutId || settled) return;
        oauthTimeoutId = setTimeout(() => {
          rejectIncompleteOAuth(incompleteOAuthMessage);
        }, PLAID_OAUTH_HANDOFF_TIMEOUT_MS);
      };
      const startOAuthReturnGraceTimer = () => {
        if (settled || !oauthInProgress || resumedRedirectUri) return;
        if (oauthReturnTimeoutId) clearTimeout(oauthReturnTimeoutId);
        oauthReturnTimeoutId = setTimeout(() => {
          if (!settled && oauthInProgress && !resumedRedirectUri) {
            rejectIncompleteOAuth(
              "Bank connection was not completed. Tap Return in Plaid and try again when your bank is ready."
            );
          }
        }, PLAID_OAUTH_RETURN_GRACE_MS);
      };

      const openHandler = (receivedRedirectUri = null) => {
        const config = {
          token: linkToken,
          onSuccess: (publicToken, metadata) => {
            emitPlaidTelemetry("plaid_link_succeeded", {
              tier: tierId,
              surface,
              reconnect,
              institutionId: getPlaidInstitutionId(metadata),
              accountCountBucket: bucketPlaidAccountCount(metadata?.accounts?.length),
            });
            finish(() => resolve({ publicToken, metadata }));
          },
          onExit: (err, metadata) => {
            if (oauthInProgress && !err) {
              void log.info("plaid", "Plaid OAuth handoff started; waiting for app redirect");
              startOAuthHandoffTimer();
              return;
            }
            if (err) {
              const normalizedError = normalizePlaidLinkExitError(err, metadata || latestEventMetadata);
              emitPlaidTelemetry("plaid_link_exited", {
                tier: tierId,
                surface,
                reconnect,
                institutionId: normalizedError?.institutionId || getPlaidInstitutionId(metadata || latestEventMetadata),
                errorCode: normalizedError?.code || getPlaidLinkErrorField(err, metadata || latestEventMetadata, "error_code"),
                errorType: normalizedError?.type || getPlaidLinkErrorField(err, metadata || latestEventMetadata, "error_type"),
                knownIssue: isKnownPlaidLinkIssue(normalizedError),
              });
              finish(() => {
                clearAttemptRecord();
                reject(normalizedError);
              });
            } else {
              emitPlaidTelemetry("plaid_link_exited", {
                tier: tierId,
                surface,
                reconnect,
                institutionId: getPlaidInstitutionId(metadata || latestEventMetadata),
                knownIssue: false,
              });
              finish(() => {
                clearAttemptRecord();
                reject(new Error("cancelled"));
              });
            }
          },
          onEvent: (eventName, metadata) => {
            latestEventMetadata = metadata || latestEventMetadata;
            const normalizedEvent = String(eventName || "").toUpperCase();
            const normalizedView = String(metadata?.view_name || "").toLowerCase();
            if (normalizedEvent === "OPEN_OAUTH" || normalizedView === "oauth") {
              oauthInProgress = true;
              startOAuthHandoffTimer();
              if (options.linkAttemptId) {
                const patch = { phase: "oauth_pending", oauthStartedAt: Date.now() };
                const institutionId = getPlaidInstitutionId(metadata || latestEventMetadata);
                const institutionName = String(
                  metadata?.institution_name || metadata?.institution?.name || ""
                ).trim();
                if (institutionId) patch.institutionId = institutionId;
                if (institutionName) patch.institutionName = institutionName;
                void updatePlaidLinkAttempt(patch).catch(() => {});
              }
            }
          },
        };
        if (receivedRedirectUri) {
          config.receivedRedirectUri = receivedRedirectUri;
        }
        handler = window.Plaid.create(config);
        try {
          handler.open();
          void log.info("plaid", receivedRedirectUri ? "handler.open() called with OAuth redirect" : "handler.open() called");
        } catch (err) {
          finish(() => reject(new Error(err?.message || "Plaid Link failed to open")));
        }
      };

      function handleOAuthRedirect(event) {
        const eventRedirectUri = event?.detail?.url;
        const redirectUri = eventRedirectUri || consumePlaidOAuthRedirectUri();
        if (!redirectUri || settled) return;
        clearPendingPlaidOAuthRedirectUriIfMatches(eventRedirectUri);
        if (redirectUri === resumedRedirectUri) return;
        resumedRedirectUri = redirectUri;
        oauthInProgress = false;
        clearOAuthTimers();
        try {
          handler?.destroy?.();
        } catch {
          /* best-effort reset before resuming OAuth */
        }
        void log.info("plaid", "Resuming Plaid Link from OAuth redirect");
        openHandler(redirectUri);
      }

      window.addEventListener(PLAID_OAUTH_REDIRECT_EVENT, handleOAuthRedirect);
      try {
        if (Capacitor.isNativePlatform()) {
          CapApp.addListener("appUrlOpen", (event) => {
            if (capturePlaidOAuthRedirect(event?.url || "")) {
              void log.info("plaid", "Captured Plaid OAuth app redirect");
            }
          })
            .then(handle => {
              nativeUrlHandle = handle;
              if (settled) void handle.remove().catch(() => {});
            })
            .catch(error => {
              void log.warn("plaid", "Could not attach native Plaid OAuth redirect listener", {
                error: error?.message || String(error),
              });
            });
          CapApp.addListener("appStateChange", (state) => {
            if (state?.isActive && oauthInProgress && !peekPlaidOAuthRedirectUri()) {
              startOAuthReturnGraceTimer();
            }
          })
            .then(handle => {
              nativeStateHandle = handle;
              if (settled) void handle.remove().catch(() => {});
            })
            .catch(() => {
              /* app state is only used to recover cancelled external OAuth handoffs */
            });
        }
      } catch {
        /* Web and test environments do not need a native appUrlOpen listener. */
      }

      const initialRedirectUri =
        resume?.receivedRedirectUri ||
        options.receivedRedirectUri ||
        consumePlaidOAuthRedirectUri() ||
        (typeof window !== "undefined" && isPlaidOAuthRedirectUri(window.location?.href || "")
          ? window.location.href
          : null);

      timeoutId = setTimeout(() => {
        try {
          handler?.exit?.({ force: true });
        } catch {
          /* best-effort close */
        }
        finish(() => reject(new Error("Plaid Link timed out. Please try again.")));
      }, PLAID_LINK_UI_TIMEOUT_MS);

      openHandler(initialRedirectUri);
    });
  }, PLAID_LINK_UI_TIMEOUT_MS + 10000, "Plaid Link flow").finally(() => {
    endPlaidExternalFlow();
    activePlaidLinkPromise = null;
  });

  return activePlaidLinkPromise;
}



export function isPlaidLinkFlowActive() {
  return Boolean(activePlaidLinkPromise);
}


export { connectBank, reconnectBank, resumePlaidLinkFlow } from "./linkFlows.js";
export { capturePlaidOAuthRedirect, normalizePlaidLinkExitError } from "./linkOAuth.js";
export { createLinkToken, exchangeToken } from "./linkToken.js";
