import { hashIdentityAlias } from "./identitySession.js";

const DEFAULT_PLAID_PRICING = Object.freeze({
  balanceCall: 0.10,
  transactionsRefreshCall: 0.12,
  transactionsAccountMonth: 0.30,
  recurringTransactionsAccountMonth: 0.15,
  liabilitiesAccountMonth: 0.20,
});
const PHASE0_PLAID_TELEMETRY_EVENTS = new Set([
  "plaid_link_started",
  "plaid_link_succeeded",
  "plaid_link_exited",
  "plaid_exchange_failed",
  "plaid_limit_blocked",
  "plaid_refresh_requested",
  "plaid_refresh_result",
  "plaid_stale_snapshot_seen",
  "plaid_reconnect_started",
  "plaid_reconnect_succeeded",
  "plaid_reconnect_failed",
  "manual_fallback_used",
  "ledger_preview_opened",
  "ledger_preview_upgraded",
]);
const REFRESH_DEMAND_EVENTS = new Set(["plaid_refresh_requested", "plaid_refresh_result"]);
const STALE_RECONNECT_ANCHOR_EVENTS = new Set(["plaid_stale_snapshot_seen", "plaid_reconnect_failed"]);
const STALE_RECONNECT_FOLLOWUP_EVENTS = new Set([
  "plaid_refresh_requested",
  "plaid_reconnect_started",
  "plaid_reconnect_succeeded",
  "manual_fallback_used",
]);
const PLAID_MANUAL_COHORT_EVENTS = new Set(["plaid_link_succeeded", "manual_fallback_used"]);
const SAFE_ENGAGEMENT_FUNNEL_EVENTS = new Set(["first_audit_completed"]);
const SUPPORT_FRICTION_EVENTS = new Set(["export_used"]);
const SAFE_ATTRIBUTION_TIERS = new Set(["free", "pro"]);
const SAFE_ATTRIBUTION_SOURCES = new Set([
  "manual",
  "maintenance",
  "webhook",
  "deep",
  "direct-balances",
  "direct-transactions",
  "direct-liabilities",
  "direct-investments",
]);
const SAFE_ATTRIBUTION_DATASETS = new Set(["balances", "transactions", "liabilities", "investments"]);
const SAFE_ACCOUNT_COUNT_BUCKETS = new Set(["0", "1", "2-3", "4-7", "8+", "unknown"]);

function toIsoDayKey(value = new Date()) {
  return value.toISOString().slice(0, 10);
}

function readRate(env, key, fallback) {
  const parsed = Number(env?.[key]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function roundCurrency(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function parseStoredJson(value, fallback = {}) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function parseContextJson(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getContextValue(context, key, fallback = "unknown") {
  const value = String(context?.[key] ?? "").trim();
  return value || fallback;
}

function incrementMap(map, key, amount = 1) {
  map.set(key, (map.get(key) || 0) + amount);
}

function mapToRows(map, fieldNames = ["key"], countField = "count") {
  return [...map.entries()]
    .map(([compoundKey, count]) => {
      const parts = String(compoundKey).split("||");
      const row = { [countField]: count };
      fieldNames.forEach((field, index) => {
        row[field] = parts[index] || "unknown";
      });
      return row;
    })
    .sort((a, b) => b[countField] - a[countField] || JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function ratio(numerator, denominator) {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : 0;
}

function classifyPlaidAccount(account = {}) {
  const type = String(account?.type || "").toLowerCase();
  if (type === "credit" || type === "depository") {
    return {
      transactionPriced: true,
      recurringPriced: true,
      liabilityPriced: type === "credit",
    };
  }
  if (type === "loan") {
    return {
      transactionPriced: false,
      recurringPriced: false,
      liabilityPriced: true,
    };
  }
  return {
    transactionPriced: false,
    recurringPriced: false,
    liabilityPriced: false,
  };
}

function summarizePhase0Telemetry(telemetryRows = []) {
  const rows = Array.isArray(telemetryRows) ? telemetryRows : [];
  const events = rows
    .map((row) => ({
      eventName: String(row?.event_name || ""),
      context: parseContextJson(row?.context_json),
    }))
    .filter((event) => PHASE0_PLAID_TELEMETRY_EVENTS.has(event.eventName));
  const count = (eventName) => events.filter((event) => event.eventName === eventName).length;

  const linkStarted = count("plaid_link_started");
  const linkSucceeded = count("plaid_link_succeeded");
  const linkExited = count("plaid_link_exited");
  const exchangeFailed = count("plaid_exchange_failed");
  const reconnectStarted = count("plaid_reconnect_started");
  const reconnectSucceeded = count("plaid_reconnect_succeeded");
  const reconnectFailed = count("plaid_reconnect_failed");
  const ledgerOpened = count("ledger_preview_opened");
  const ledgerUpgraded = count("ledger_preview_upgraded");

  const limitBlocks = new Map();
  const refreshRequests = new Map();
  const refreshResults = new Map();
  const staleSnapshots = new Map();
  const manualFallback = new Map();
  const ledgerPlans = new Map();

  for (const event of events) {
    const context = event.context;
    const tier = getContextValue(context, "tier");
    const source = getContextValue(context, "source");
    const result = getContextValue(context, "result");
    const ageBucket = getContextValue(context, "ageBucket");
    const reason = getContextValue(context, "reason");
    const recordType = getContextValue(context, "recordType");
    const plan = getContextValue(context, "plan");

    if (event.eventName === "plaid_limit_blocked") {
      incrementMap(limitBlocks, `${tier}||${source}`);
    } else if (event.eventName === "plaid_refresh_requested") {
      incrementMap(refreshRequests, `${tier}||${source}`);
    } else if (event.eventName === "plaid_refresh_result") {
      incrementMap(refreshResults, `${tier}||${source}||${result}`);
    } else if (event.eventName === "plaid_stale_snapshot_seen") {
      incrementMap(staleSnapshots, `${tier}||${ageBucket}`);
    } else if (event.eventName === "manual_fallback_used") {
      incrementMap(manualFallback, `${tier}||${reason}||${recordType}`);
    } else if (event.eventName === "ledger_preview_upgraded") {
      incrementMap(ledgerPlans, `${plan}`);
    }
  }

  return {
    status: events.length > 0 ? "available" : "empty",
    rowCount: events.length,
    linkFunnel: {
      started: linkStarted,
      succeeded: linkSucceeded,
      exited: linkExited,
      exchangeFailed,
      successRateFromStarts: ratio(linkSucceeded, linkStarted),
      exitRateFromStarts: ratio(linkExited, linkStarted),
      exchangeFailureRateFromStarts: ratio(exchangeFailed, linkStarted),
    },
    limitBlocks: {
      total: count("plaid_limit_blocked"),
      byTierSource: mapToRows(limitBlocks, ["tier", "source"]),
    },
    refresh: {
      requested: {
        total: count("plaid_refresh_requested"),
        byTierSource: mapToRows(refreshRequests, ["tier", "source"]),
      },
      result: {
        total: count("plaid_refresh_result"),
        byTierSourceResult: mapToRows(refreshResults, ["tier", "source", "result"]),
      },
    },
    staleSnapshots: {
      total: count("plaid_stale_snapshot_seen"),
      byTierAgeBucket: mapToRows(staleSnapshots, ["tier", "ageBucket"]),
    },
    reconnect: {
      started: reconnectStarted,
      succeeded: reconnectSucceeded,
      failed: reconnectFailed,
      successRateFromStarts: ratio(reconnectSucceeded, reconnectStarted),
      failureRateFromStarts: ratio(reconnectFailed, reconnectStarted),
    },
    manualFallback: {
      total: count("manual_fallback_used"),
      byTierReasonRecordType: mapToRows(manualFallback, ["tier", "reason", "recordType"]),
    },
    ledgerPreview: {
      opened: ledgerOpened,
      upgraded: ledgerUpgraded,
      upgradeRateFromOpened: ratio(ledgerUpgraded, ledgerOpened),
      upgradesByPlan: mapToRows(ledgerPlans, ["plan"]),
    },
    conversionRetentionProxies: {
      status: events.length > 0 ? "partial" : "unavailable",
      available: [
        "ledger_preview_opened",
        "ledger_preview_upgraded",
        "plaid_link_succeeded",
      ],
      unavailable: [
        "true paid conversion attribution outside ledger paywall source",
        "retention cohorts",
        "churn after Plaid failure",
      ],
    },
  };
}

function getPhase0PlaidTelemetryEvents(telemetryRows = []) {
  return (Array.isArray(telemetryRows) ? telemetryRows : [])
    .map((row) => ({
      eventName: String(row?.event_name || ""),
      deviceId: String(row?.device_id || "").trim(),
      createdAt: String(row?.created_at || ""),
      context: parseContextJson(row?.context_json),
    }))
    .filter((event) => PHASE0_PLAID_TELEMETRY_EVENTS.has(event.eventName));
}

function getAdminTelemetryEvents(telemetryRows = []) {
  return (Array.isArray(telemetryRows) ? telemetryRows : [])
    .map((row) => ({
      eventName: String(row?.event_name || ""),
      deviceId: String(row?.device_id || "").trim(),
      createdAt: String(row?.created_at || ""),
      context: parseContextJson(row?.context_json),
    }))
    .filter((event) =>
      PHASE0_PLAID_TELEMETRY_EVENTS.has(event.eventName) ||
      SAFE_ENGAGEMENT_FUNNEL_EVENTS.has(event.eventName) ||
      SUPPORT_FRICTION_EVENTS.has(event.eventName)
    );
}

function hasUpgradeProxy(event = {}) {
  const context = event.context || {};
  return (
    event.eventName === "ledger_preview_upgraded" ||
    context.converted === true ||
    Boolean(String(context.plan || "").trim()) ||
    Boolean(String(context.tierBefore || "").trim())
  );
}

function getTelemetryTimestampMs(value) {
  const timestamp = new Date(String(value || "")).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function normalizeTelemetryGroupValue(value) {
  return String(value || "unknown").trim().slice(0, 60) || "unknown";
}

function normalizeTelemetryGroupField(context = {}, key) {
  const value = context?.[key];
  if (value === true || value === false) return String(value);
  const text = String(value || "").trim();
  if (!text) return "unknown";
  if (!/^[A-Za-z0-9_.:+-]{1,60}$/.test(text)) return "unknown";
  return text;
}

function uniqueDeviceCount(events = []) {
  return new Set(events.map((event) => event.deviceId).filter(Boolean)).size;
}

function summarizeCohortWindow(sourceEvents = [], outcomeEvents = [], windowDays = 30) {
  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  const upgradedDevices = new Set();
  const matchedUpgradeKeys = new Set();

  for (const sourceEvent of sourceEvents) {
    for (const outcomeEvent of outcomeEvents) {
      if (
        outcomeEvent.deviceId !== sourceEvent.deviceId ||
        outcomeEvent.timestampMs < sourceEvent.timestampMs ||
        (outcomeEvent.timestampMs - sourceEvent.timestampMs) > windowMs
      ) {
        continue;
      }
      upgradedDevices.add(sourceEvent.deviceId);
      matchedUpgradeKeys.add(`${outcomeEvent.eventName}||${outcomeEvent.deviceId}||${outcomeEvent.timestampMs}`);
    }
  }

  const sourceDevices = uniqueDeviceCount(sourceEvents);
  return {
    upgradeEvents: matchedUpgradeKeys.size,
    upgradedDevices: upgradedDevices.size,
    conversionRate: ratio(upgradedDevices.size, sourceDevices),
  };
}

function summarizeLaterCohortWindow(sourceEvents = [], outcomeEvents = [], windowDays = 30) {
  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  const outcomeDevices = new Set();
  const matchedOutcomeKeys = new Set();

  for (const sourceEvent of sourceEvents) {
    for (const outcomeEvent of outcomeEvents) {
      if (
        outcomeEvent.deviceId !== sourceEvent.deviceId ||
        outcomeEvent.timestampMs <= sourceEvent.timestampMs ||
        (outcomeEvent.timestampMs - sourceEvent.timestampMs) > windowMs
      ) {
        continue;
      }
      outcomeDevices.add(sourceEvent.deviceId);
      matchedOutcomeKeys.add(`${outcomeEvent.eventName}||${outcomeEvent.deviceId}||${outcomeEvent.timestampMs}`);
    }
  }

  const sourceDevices = uniqueDeviceCount(sourceEvents);
  return {
    outcomeEvents: matchedOutcomeKeys.size,
    outcomeDevices: outcomeDevices.size,
    outcomeRate: ratio(outcomeDevices.size, sourceDevices),
  };
}

function summarizeLedgerPreviewUpgradeCohort(telemetryRows = []) {
  const events = getPhase0PlaidTelemetryEvents(telemetryRows)
    .map((event) => ({
      ...event,
      timestampMs: getTelemetryTimestampMs(event.createdAt),
    }))
    .filter((event) => event.eventName === "ledger_preview_opened" || event.eventName === "ledger_preview_upgraded");
  const previews = events.filter((event) => event.eventName === "ledger_preview_opened" && event.deviceId && event.timestampMs > 0);
  const upgrades = events.filter((event) => event.eventName === "ledger_preview_upgraded" && event.deviceId && event.timestampMs > 0);
  const windows = [1, 7, 30];

  const groups = new Map();
  for (const upgrade of upgrades) {
    const tierBefore = normalizeTelemetryGroupValue(upgrade.context?.tierBefore || upgrade.context?.tier);
    const plan = normalizeTelemetryGroupValue(upgrade.context?.plan);
    const key = `${tierBefore}||${plan}`;
    const current = groups.get(key) || {
      tierBefore,
      plan,
      upgradeEvents: 0,
      upgradedDevices: new Set(),
    };
    current.upgradeEvents += 1;
    current.upgradedDevices.add(upgrade.deviceId);
    groups.set(key, current);
  }

  return {
    status: previews.length || upgrades.length ? "available" : "empty",
    windows: windows.map((windowDays) => {
      const windowMs = windowDays * 24 * 60 * 60 * 1000;
      const upgradedDevices = new Set();
      let upgradeEvents = 0;

      for (const preview of previews) {
        const matchingUpgrades = upgrades.filter((upgrade) =>
          upgrade.deviceId === preview.deviceId &&
          upgrade.timestampMs >= preview.timestampMs &&
          (upgrade.timestampMs - preview.timestampMs) <= windowMs
        );
        if (matchingUpgrades.length > 0) upgradedDevices.add(preview.deviceId);
        upgradeEvents += matchingUpgrades.length;
      }

      const previewDevices = uniqueDeviceCount(previews);
      return {
        windowDays,
        previewEvents: previews.length,
        previewDevices,
        upgradeEvents,
        upgradedDevices: upgradedDevices.size,
        conversionRate: ratio(upgradedDevices.size, previewDevices),
      };
    }),
    byTierBeforePlan: [...groups.values()]
      .map((group) => ({
        tierBefore: group.tierBefore,
        plan: group.plan,
        upgradeEvents: group.upgradeEvents,
        upgradedDevices: group.upgradedDevices.size,
      }))
      .sort((a, b) => b.upgradeEvents - a.upgradeEvents || a.tierBefore.localeCompare(b.tierBefore) || a.plan.localeCompare(b.plan)),
  };
}

function summarizeCapHitUpgradeCohort(telemetryRows = []) {
  const events = getPhase0PlaidTelemetryEvents(telemetryRows)
    .map((event) => ({
      ...event,
      timestampMs: getTelemetryTimestampMs(event.createdAt),
    }));
  const capHits = events.filter((event) => event.eventName === "plaid_limit_blocked" && event.deviceId && event.timestampMs > 0);
  const upgrades = events.filter((event) => hasUpgradeProxy(event) && event.deviceId && event.timestampMs > 0);
  const windows = [1, 7, 30];
  const capHitDevices = uniqueDeviceCount(capHits);

  const groups = new Map();
  for (const capHit of capHits) {
    const tier = normalizeTelemetryGroupValue(capHit.context?.tier);
    const source = normalizeTelemetryGroupValue(capHit.context?.source);
    const surface = normalizeTelemetryGroupValue(capHit.context?.surface);
    const key = `${tier}||${source}||${surface}`;
    const current = groups.get(key) || {
      tier,
      source,
      surface,
      capHits: [],
    };
    current.capHits.push(capHit);
    groups.set(key, current);
  }

  return {
    status: capHits.length || upgrades.length ? "available" : "empty",
    windows: windows.map((windowDays) => {
      const windowSummary = summarizeCohortWindow(capHits, upgrades, windowDays);
      return {
        windowDays,
        capHitEvents: capHits.length,
        capHitDevices,
        upgradeEvents: windowSummary.upgradeEvents,
        upgradedDevices: windowSummary.upgradedDevices,
        conversionRate: windowSummary.conversionRate,
      };
    }),
    byTierSourceSurface: [...groups.values()]
      .flatMap((group) =>
        windows.map((windowDays) => {
          const windowSummary = summarizeCohortWindow(group.capHits, upgrades, windowDays);
          return {
            windowDays,
            tier: group.tier,
            source: group.source,
            surface: group.surface,
            capHitEvents: group.capHits.length,
            capHitDevices: uniqueDeviceCount(group.capHits),
            upgradeEvents: windowSummary.upgradeEvents,
            upgradedDevices: windowSummary.upgradedDevices,
            conversionRate: windowSummary.conversionRate,
          };
        })
      )
      .sort((a, b) =>
        a.windowDays - b.windowDays ||
        b.capHitEvents - a.capHitEvents ||
        a.tier.localeCompare(b.tier) ||
        a.source.localeCompare(b.source) ||
        a.surface.localeCompare(b.surface)
      ),
  };
}

function isRefreshEngagementEvent(event = {}) {
  if (REFRESH_DEMAND_EVENTS.has(event.eventName)) return false;
  return PHASE0_PLAID_TELEMETRY_EVENTS.has(event.eventName) || SAFE_ENGAGEMENT_FUNNEL_EVENTS.has(event.eventName);
}

function summarizeRefreshDemandEngagementCohort(telemetryRows = []) {
  const events = getAdminTelemetryEvents(telemetryRows)
    .map((event) => ({
      ...event,
      timestampMs: getTelemetryTimestampMs(event.createdAt),
    }));
  const refreshes = events.filter((event) => REFRESH_DEMAND_EVENTS.has(event.eventName) && event.deviceId && event.timestampMs > 0);
  const engagements = events.filter((event) => isRefreshEngagementEvent(event) && event.deviceId && event.timestampMs > 0);
  const windows = [1, 7, 30];
  const refreshDevices = uniqueDeviceCount(refreshes);

  const groups = new Map();
  for (const refresh of refreshes) {
    const tier = normalizeTelemetryGroupField(refresh.context, "tier");
    const source = normalizeTelemetryGroupField(refresh.context, "source");
    const surface = normalizeTelemetryGroupField(refresh.context, "surface");
    const result = normalizeTelemetryGroupField(refresh.context, "result");
    const reason = normalizeTelemetryGroupField(refresh.context, "reason");
    const key = `${tier}||${source}||${surface}||${result}||${reason}`;
    const current = groups.get(key) || {
      tier,
      source,
      surface,
      result,
      reason,
      refreshes: [],
    };
    current.refreshes.push(refresh);
    groups.set(key, current);
  }

  return {
    status: refreshes.length || engagements.length ? "available" : "empty",
    windows: windows.map((windowDays) => {
      const windowSummary = summarizeCohortWindow(refreshes, engagements, windowDays);
      return {
        windowDays,
        refreshEvents: refreshes.length,
        refreshDevices,
        engagedEvents: windowSummary.upgradeEvents,
        engagedDevices: windowSummary.upgradedDevices,
        engagementRate: windowSummary.conversionRate,
      };
    }),
    byTierSourceSurfaceResultReason: [...groups.values()]
      .flatMap((group) =>
        windows.map((windowDays) => {
          const windowSummary = summarizeCohortWindow(group.refreshes, engagements, windowDays);
          return {
            windowDays,
            tier: group.tier,
            source: group.source,
            surface: group.surface,
            result: group.result,
            reason: group.reason,
            refreshEvents: group.refreshes.length,
            refreshDevices: uniqueDeviceCount(group.refreshes),
            engagedEvents: windowSummary.upgradeEvents,
            engagedDevices: windowSummary.upgradedDevices,
            engagementRate: windowSummary.conversionRate,
          };
        })
      )
      .sort((a, b) =>
        a.windowDays - b.windowDays ||
        b.refreshEvents - a.refreshEvents ||
        a.tier.localeCompare(b.tier) ||
        a.source.localeCompare(b.source) ||
        a.surface.localeCompare(b.surface) ||
        a.result.localeCompare(b.result) ||
        a.reason.localeCompare(b.reason)
      ),
  };
}

function isStaleReconnectFollowupEvent(event = {}) {
  return STALE_RECONNECT_FOLLOWUP_EVENTS.has(event.eventName) || SUPPORT_FRICTION_EVENTS.has(event.eventName);
}

function summarizeStaleReconnectFrictionCohort(telemetryRows = []) {
  const events = getAdminTelemetryEvents(telemetryRows)
    .map((event) => ({
      ...event,
      timestampMs: getTelemetryTimestampMs(event.createdAt),
    }));
  const anchors = events.filter((event) => STALE_RECONNECT_ANCHOR_EVENTS.has(event.eventName) && event.deviceId && event.timestampMs > 0);
  const followups = events.filter((event) => isStaleReconnectFollowupEvent(event) && event.deviceId && event.timestampMs > 0);
  const windows = [1, 7, 30];
  const anchorDevices = uniqueDeviceCount(anchors);

  const groups = new Map();
  for (const anchor of anchors) {
    const anchorType = anchor.eventName === "plaid_stale_snapshot_seen" ? "stale_snapshot" : "reconnect_failed";
    const tier = normalizeTelemetryGroupField(anchor.context, "tier");
    const surface = normalizeTelemetryGroupField(anchor.context, "surface");
    const ageBucket = normalizeTelemetryGroupField(anchor.context, "ageBucket");
    const errorType = normalizeTelemetryGroupField(anchor.context, "errorType");
    const key = `${anchorType}||${tier}||${surface}||${ageBucket}||${errorType}`;
    const current = groups.get(key) || {
      anchorType,
      tier,
      surface,
      ageBucket,
      errorType,
      anchors: [],
    };
    current.anchors.push(anchor);
    groups.set(key, current);
  }

  return {
    status: anchors.length || followups.length ? "available" : "empty",
    windows: windows.map((windowDays) => {
      const windowSummary = summarizeCohortWindow(anchors, followups, windowDays);
      return {
        windowDays,
        anchorEvents: anchors.length,
        anchorDevices,
        followupEvents: windowSummary.upgradeEvents,
        followupDevices: windowSummary.upgradedDevices,
        followupRate: windowSummary.conversionRate,
      };
    }),
    byAnchorTypeTierSurfaceAgeBucketErrorType: [...groups.values()]
      .flatMap((group) =>
        windows.map((windowDays) => {
          const windowSummary = summarizeCohortWindow(group.anchors, followups, windowDays);
          return {
            windowDays,
            anchorType: group.anchorType,
            tier: group.tier,
            surface: group.surface,
            ageBucket: group.ageBucket,
            errorType: group.errorType,
            anchorEvents: group.anchors.length,
            anchorDevices: uniqueDeviceCount(group.anchors),
            followupEvents: windowSummary.upgradeEvents,
            followupDevices: windowSummary.upgradedDevices,
            followupRate: windowSummary.conversionRate,
          };
        })
      )
      .sort((a, b) =>
        a.windowDays - b.windowDays ||
        b.anchorEvents - a.anchorEvents ||
        a.anchorType.localeCompare(b.anchorType) ||
        a.tier.localeCompare(b.tier) ||
        a.surface.localeCompare(b.surface) ||
        a.ageBucket.localeCompare(b.ageBucket) ||
        a.errorType.localeCompare(b.errorType)
      ),
  };
}

function isPlaidManualOutcomeEvent(event = {}) {
  return (
    hasUpgradeProxy(event) ||
    isRefreshEngagementEvent(event) ||
    REFRESH_DEMAND_EVENTS.has(event.eventName) ||
    event.eventName === "plaid_reconnect_started" ||
    event.eventName === "plaid_reconnect_succeeded" ||
    event.eventName === "plaid_reconnect_failed"
  );
}

function summarizePlaidLinkedManualOnlyCohort(telemetryRows = []) {
  const events = getAdminTelemetryEvents(telemetryRows)
    .map((event) => ({
      ...event,
      timestampMs: getTelemetryTimestampMs(event.createdAt),
    }));
  const cohortEvents = events.filter((event) => PLAID_MANUAL_COHORT_EVENTS.has(event.eventName) && event.deviceId && event.timestampMs > 0);
  const outcomes = events.filter((event) => isPlaidManualOutcomeEvent(event) && event.deviceId && event.timestampMs > 0);
  const windows = [1, 7, 30];
  const cohorts = [
    {
      cohort: "plaid_linked",
      events: cohortEvents.filter((event) => event.eventName === "plaid_link_succeeded"),
    },
    {
      cohort: "manual_only",
      events: cohortEvents.filter((event) => event.eventName === "manual_fallback_used"),
    },
  ];

  const groups = new Map();
  for (const cohortEvent of cohortEvents) {
    const cohort = cohortEvent.eventName === "plaid_link_succeeded" ? "plaid_linked" : "manual_only";
    const tier = normalizeTelemetryGroupField(cohortEvent.context, "tier");
    const surface = normalizeTelemetryGroupField(cohortEvent.context, "surface");
    const reason = normalizeTelemetryGroupField(cohortEvent.context, "reason");
    const key = `${cohort}||${tier}||${surface}||${reason}`;
    const current = groups.get(key) || {
      cohort,
      tier,
      surface,
      reason,
      events: [],
    };
    current.events.push(cohortEvent);
    groups.set(key, current);
  }

  return {
    status: cohortEvents.length || outcomes.length ? "available" : "empty",
    windows: cohorts.flatMap(({ cohort, events: sourceEvents }) =>
      windows.map((windowDays) => {
        const windowSummary = summarizeLaterCohortWindow(sourceEvents, outcomes, windowDays);
        return {
          windowDays,
          cohort,
          cohortEvents: sourceEvents.length,
          cohortDevices: uniqueDeviceCount(sourceEvents),
          outcomeEvents: windowSummary.outcomeEvents,
          outcomeDevices: windowSummary.outcomeDevices,
          outcomeRate: windowSummary.outcomeRate,
        };
      })
    ),
    byCohortTierSurfaceReason: [...groups.values()]
      .flatMap((group) =>
        windows.map((windowDays) => {
          const windowSummary = summarizeLaterCohortWindow(group.events, outcomes, windowDays);
          return {
            windowDays,
            cohort: group.cohort,
            tier: group.tier,
            surface: group.surface,
            reason: group.reason,
            cohortEvents: group.events.length,
            cohortDevices: uniqueDeviceCount(group.events),
            outcomeEvents: windowSummary.outcomeEvents,
            outcomeDevices: windowSummary.outcomeDevices,
            outcomeRate: windowSummary.outcomeRate,
          };
        })
      )
      .sort((a, b) =>
        a.windowDays - b.windowDays ||
        a.cohort.localeCompare(b.cohort) ||
        b.cohortEvents - a.cohortEvents ||
        a.tier.localeCompare(b.tier) ||
        a.surface.localeCompare(b.surface) ||
        a.reason.localeCompare(b.reason)
      ),
  };
}

async function summarizePlaidOutcomeJoinFeasibility({
  telemetryRows = [],
  identityAliasRows = [],
  identityAliasStatus = "available",
  identityAliasUnavailableReason = "",
  env = {},
} = {}) {
  const events = getPhase0PlaidTelemetryEvents(telemetryRows);
  const deviceIds = Array.from(new Set(events.map((event) => event.deviceId).filter(Boolean)));
  const upgradeProxyEvents = events.filter(hasUpgradeProxy);
  const upgradeProxyDevices = new Set(upgradeProxyEvents.map((event) => event.deviceId).filter(Boolean));

  const unavailableBase = {
    status: identityAliasStatus === "unavailable" ? "unavailable" : events.length > 0 ? "available" : "empty",
    reason: identityAliasStatus === "unavailable" ? identityAliasUnavailableReason : undefined,
    plaidTelemetryEvents: events.length,
    plaidTelemetryDevices: deviceIds.length,
    mappedDevices: 0,
    unmappedDevices: deviceIds.length,
    mappedActors: 0,
    joinCoverageRate: 0,
    upgradeProxyEvents: upgradeProxyEvents.length,
    upgradeProxyDevices: upgradeProxyDevices.size,
    unavailable: {
      truePaidConversion: "unavailable: no global paid conversion event is joined to Plaid telemetry yet",
      retention: "unavailable: no durable retention cohort table exists yet",
      supportTickets: "unavailable: support burden outside telemetry is not joined",
    },
  };

  if (identityAliasStatus === "unavailable") return unavailableBase;
  if (!events.length) return unavailableBase;

  let aliasByHash;
  try {
    aliasByHash = new Map(
      (identityAliasRows || [])
        .filter((row) => row?.alias_hash && row?.actor_id)
        .map((row) => [String(row.alias_hash), String(row.actor_id)])
    );
    const mappedActors = new Set();
    let mappedDevices = 0;
    for (const deviceId of deviceIds) {
      const aliasHash = await hashIdentityAlias("device", deviceId, env);
      const actorId = aliasByHash.get(aliasHash);
      if (!actorId) continue;
      mappedDevices += 1;
      mappedActors.add(actorId);
    }
    return {
      ...unavailableBase,
      mappedDevices,
      unmappedDevices: Math.max(0, deviceIds.length - mappedDevices),
      mappedActors: mappedActors.size,
      joinCoverageRate: ratio(mappedDevices, deviceIds.length),
    };
  } catch {
    return {
      ...unavailableBase,
      status: "unavailable",
      reason: "identity alias hashing is unavailable in this environment",
      mappedDevices: 0,
      unmappedDevices: deviceIds.length,
      mappedActors: 0,
      joinCoverageRate: 0,
    };
  }
}

async function summarizeAiCostRelationshipFeasibility({
  telemetryRows = [],
  aiUsageRows = [],
  aiUsageStatus = "available",
  aiUsageUnavailableReason = "",
  identityAliasRows = [],
  identityAliasStatus = "available",
  identityAliasUnavailableReason = "",
  env = {},
} = {}) {
  const events = getAdminTelemetryEvents(telemetryRows);
  const aiRows = Array.isArray(aiUsageRows) ? aiUsageRows : [];
  const aiActorIds = new Set(aiRows.map((row) => String(row?.user_id || "").trim()).filter(Boolean));
  const cohortDefinitions = [
    { cohort: "plaid_linked", eventNames: ["plaid_link_succeeded"] },
    { cohort: "manual_only", eventNames: ["manual_fallback_used"] },
    { cohort: "cap_hit", eventNames: ["plaid_limit_blocked"] },
    { cohort: "refresh_demand", eventNames: ["plaid_refresh_requested", "plaid_refresh_result"] },
    { cohort: "stale_reconnect_friction", eventNames: ["plaid_stale_snapshot_seen", "plaid_reconnect_failed"] },
  ];
  const joinablePlaidCohorts = cohortDefinitions.map(({ cohort, eventNames }) => {
    const matchingEvents = events.filter((event) => eventNames.includes(event.eventName));
    return {
      cohort,
      telemetryEvents: matchingEvents.length,
      telemetryDevices: uniqueDeviceCount(matchingEvents),
    };
  });
  const plaidDeviceIds = Array.from(new Set(
    events
      .filter((event) => cohortDefinitions.some(({ eventNames }) => eventNames.includes(event.eventName)))
      .map((event) => event.deviceId)
      .filter(Boolean)
  ));
  const base = {
    status: "empty",
    aiUsageRows: aiRows.length,
    mappedActorCoverage: {
      plaidTelemetryDevices: plaidDeviceIds.length,
      mappedPlaidDevices: 0,
      mappedPlaidActors: 0,
      aiUsageActors: aiActorIds.size,
      joinableActors: 0,
      coverageRate: 0,
    },
    joinablePlaidCohorts,
    unavailable: {
      causalJoin: "unavailable: no durable Plaid-to-AI causal attribution table exists",
      rawCostAttribution: "unavailable: admin output intentionally excludes raw user/device identifiers",
    },
  };

  if (aiUsageStatus === "unavailable") {
    return {
      ...base,
      status: "unavailable",
      reason: aiUsageUnavailableReason || "ai_usage_daily table is not present in the active database",
      unavailable: {
        ...base.unavailable,
        aiUsage: aiUsageUnavailableReason || "ai_usage_daily table is not present in the active database",
      },
    };
  }

  if (identityAliasStatus === "unavailable") {
    return {
      ...base,
      status: aiRows.length || plaidDeviceIds.length ? "partial" : "unavailable",
      reason: identityAliasUnavailableReason || "identity_actor_aliases table is not present in the active database",
      unavailable: {
        ...base.unavailable,
        aliasBridge: identityAliasUnavailableReason || "identity_actor_aliases table is not present in the active database",
      },
    };
  }

  if (!aiRows.length && !plaidDeviceIds.length) return base;

  try {
    const aliasByHash = new Map(
      (identityAliasRows || [])
        .filter((row) => row?.alias_hash && row?.actor_id)
        .map((row) => [String(row.alias_hash), String(row.actor_id)])
    );
    const mappedActors = new Set();
    let mappedDevices = 0;
    for (const deviceId of plaidDeviceIds) {
      const aliasHash = await hashIdentityAlias("device", deviceId, env);
      const actorId = aliasByHash.get(aliasHash);
      if (!actorId) continue;
      mappedDevices += 1;
      mappedActors.add(actorId);
    }
    let joinableActors = 0;
    for (const actorId of mappedActors) {
      if (aiActorIds.has(actorId)) joinableActors += 1;
    }
    return {
      ...base,
      status: "available",
      mappedActorCoverage: {
        plaidTelemetryDevices: plaidDeviceIds.length,
        mappedPlaidDevices: mappedDevices,
        mappedPlaidActors: mappedActors.size,
        aiUsageActors: aiActorIds.size,
        joinableActors,
        coverageRate: ratio(joinableActors, mappedActors.size),
      },
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      reason: "identity alias hashing is unavailable in this environment",
      unavailable: {
        ...base.unavailable,
        aliasHashing: "identity alias hashing is unavailable in this environment",
      },
    };
  }
}

function summarizePlaidCostAttribution({ pricing = DEFAULT_PLAID_PRICING, usageRows = [] } = {}) {
  const sourceDataset = new Map();
  const add = (source, dataset, calls, unitCost) => {
    const safeCalls = Math.max(0, Number(calls || 0));
    if (!safeCalls) return;
    const key = `${source || "unknown"}||${dataset}`;
    const current = sourceDataset.get(key) || { source: source || "unknown", dataset, calls: 0, estimatedCost: 0 };
    current.calls += safeCalls;
    current.estimatedCost = roundCurrency(current.estimatedCost + safeCalls * unitCost);
    sourceDataset.set(key, current);
  };

  for (const row of usageRows || []) {
    const source = String(row?.source || "unknown");
    add(source, "balances", row?.balance_calls, pricing.balanceCall);
    add(source, "transactions", row?.transaction_refresh_calls, pricing.transactionsRefreshCall);
    add(source, "liabilities", row?.liability_calls, 0);
  }

  return {
    status: sourceDataset.size > 0 ? "available" : "empty",
    byTierSourceDataset: "unavailable: plaid_usage_daily does not store tier",
    bySourceDataset: [...sourceDataset.values()]
      .sort((a, b) => b.estimatedCost - a.estimatedCost || a.source.localeCompare(b.source) || a.dataset.localeCompare(b.dataset)),
  };
}

function getPlaidDatasetUnitCost(dataset, pricing = DEFAULT_PLAID_PRICING) {
  if (dataset === "balances") return pricing.balanceCall;
  if (dataset === "transactions") return pricing.transactionsRefreshCall;
  if (dataset === "liabilities") return 0;
  return 0;
}

function normalizeAttributionTier(value) {
  const tier = String(value || "").trim().toLowerCase();
  return SAFE_ATTRIBUTION_TIERS.has(tier) ? tier : "unknown";
}

function normalizeAttributionSource(value) {
  const source = String(value || "").trim().toLowerCase();
  return SAFE_ATTRIBUTION_SOURCES.has(source) ? source : "unknown";
}

function normalizeAttributionDataset(value) {
  const dataset = String(value || "").trim().toLowerCase();
  return SAFE_ATTRIBUTION_DATASETS.has(dataset) ? dataset : "";
}

function normalizeAttributionDatasets(value) {
  const candidates = (() => {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") return [value];
    if (value && typeof value === "object") {
      return Object.entries(value)
        .filter(([, enabled]) => Boolean(enabled))
        .map(([dataset]) => dataset);
    }
    return [];
  })();
  return Array.from(new Set(candidates.map(normalizeAttributionDataset).filter(Boolean)));
}

function normalizeAccountCountBucket(value) {
  const bucket = String(value || "").trim();
  return SAFE_ACCOUNT_COUNT_BUCKETS.has(bucket) ? bucket : "unknown";
}

function normalizePositiveInteger(value, fallback = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.floor(parsed));
}

function summarizePlaidUsageAttribution({
  pricing = DEFAULT_PLAID_PRICING,
  attributionRows = [],
  status = "available",
  reason,
} = {}) {
  const unavailable = {
    historical: "unavailable: historical tier/source/dataset attribution before plaid_usage_attribution_daily is populated",
    aiCostJoin: "unavailable: no Plaid-to-AI causal cost attribution table exists",
  };

  if (status === "unavailable") {
    return {
      status: "unavailable",
      reason: reason || "plaid_usage_attribution_daily is not available",
      totals: { calls: 0, itemCount: 0, estimatedCost: 0 },
      byTierSourceDataset: [],
      byTier: [],
      bySourceDataset: [],
      unavailable,
    };
  }

  const tierSourceDataset = new Map();
  const tierTotals = new Map();
  const sourceDatasetTotals = new Map();
  const totals = { calls: 0, itemCount: 0, estimatedCost: 0 };

  const addCost = (map, key, base, calls, itemCount, cost) => {
    const current = map.get(key) || { ...base, calls: 0, itemCount: 0, estimatedCost: 0 };
    current.calls += calls;
    current.itemCount += itemCount;
    current.estimatedCost = roundCurrency(current.estimatedCost + cost);
    map.set(key, current);
  };

  for (const row of attributionRows || []) {
    const tier = normalizeAttributionTier(row?.tier);
    const source = normalizeAttributionSource(row?.source);
    const dataset = normalizeAttributionDataset(row?.dataset);
    const accountCountBucket = normalizeAccountCountBucket(row?.account_count_bucket);
    if (!dataset) continue;
    const calls = Math.max(0, Number(row?.call_count || 0));
    const itemCount = Math.max(0, Number(row?.item_count || 0));
    if (!calls && !itemCount) continue;
    const estimatedCost = roundCurrency(calls * getPlaidDatasetUnitCost(dataset, pricing));
    totals.calls += calls;
    totals.itemCount += itemCount;
    totals.estimatedCost = roundCurrency(totals.estimatedCost + estimatedCost);

    addCost(
      tierSourceDataset,
      `${tier}||${source}||${dataset}||${accountCountBucket}`,
      { tier, source, dataset, accountCountBucket },
      calls,
      itemCount,
      estimatedCost
    );
    addCost(tierTotals, tier, { tier }, calls, itemCount, estimatedCost);
    addCost(
      sourceDatasetTotals,
      `${source}||${dataset}`,
      { source, dataset },
      calls,
      itemCount,
      estimatedCost
    );
  }

  const sortByCost = (rows) =>
    [...rows].sort((a, b) => b.estimatedCost - a.estimatedCost || b.calls - a.calls || JSON.stringify(a).localeCompare(JSON.stringify(b)));

  return {
    status: tierSourceDataset.size > 0 ? "available" : "empty",
    totals,
    byTierSourceDataset: sortByCost(tierSourceDataset.values()),
    byTier: sortByCost(tierTotals.values()),
    bySourceDataset: sortByCost(sourceDatasetTotals.values()),
    unavailable,
  };
}

export function getPlaidPricing(env = {}) {
  return {
    balanceCall: readRate(env, "PLAID_PRICE_BALANCE_CALL", DEFAULT_PLAID_PRICING.balanceCall),
    transactionsRefreshCall: readRate(env, "PLAID_PRICE_TRANSACTIONS_REFRESH_CALL", DEFAULT_PLAID_PRICING.transactionsRefreshCall),
    transactionsAccountMonth: readRate(env, "PLAID_PRICE_TRANSACTIONS_ACCOUNT_MONTH", DEFAULT_PLAID_PRICING.transactionsAccountMonth),
    recurringTransactionsAccountMonth: readRate(env, "PLAID_PRICE_RECURRING_ACCOUNT_MONTH", DEFAULT_PLAID_PRICING.recurringTransactionsAccountMonth),
    liabilitiesAccountMonth: readRate(env, "PLAID_PRICE_LIABILITIES_ACCOUNT_MONTH", DEFAULT_PLAID_PRICING.liabilitiesAccountMonth),
  };
}

export async function recordPlaidUsageDaily(
  db,
  {
    userId,
    itemId,
    source,
    balancesRefreshed = false,
    transactionsRefreshed = false,
    liabilitiesRefreshed = false,
    at = new Date(),
  } = {}
) {
  if (!db || !userId || !itemId || !source) return;
  const balanceCalls = balancesRefreshed ? 1 : 0;
  const transactionRefreshCalls = transactionsRefreshed ? 1 : 0;
  const liabilityCalls = liabilitiesRefreshed ? 1 : 0;
  if (!balanceCalls && !transactionRefreshCalls && !liabilityCalls) return;

  await db.prepare(
    `INSERT INTO plaid_usage_daily (
       day_key,
       user_id,
       item_id,
       source,
       balance_calls,
       transaction_refresh_calls,
       liability_calls
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(day_key, user_id, item_id, source) DO UPDATE SET
       balance_calls = plaid_usage_daily.balance_calls + excluded.balance_calls,
       transaction_refresh_calls = plaid_usage_daily.transaction_refresh_calls + excluded.transaction_refresh_calls,
       liability_calls = plaid_usage_daily.liability_calls + excluded.liability_calls,
       updated_at = CURRENT_TIMESTAMP`
  ).bind(
    toIsoDayKey(at),
    userId,
    itemId,
    source,
    balanceCalls,
    transactionRefreshCalls,
    liabilityCalls
  ).run();
}

export async function recordPlaidUsageAttributionDaily(
  db,
  {
    tier,
    source,
    datasets,
    callCount = 1,
    itemCount = 1,
    accountCountBucket = "unknown",
    at = new Date(),
  } = {}
) {
  if (!db) return false;

  const normalizedDatasets = normalizeAttributionDatasets(datasets);
  const safeCallCount = normalizePositiveInteger(callCount, 1);
  const safeItemCount = normalizePositiveInteger(itemCount, 1);
  if (!normalizedDatasets.length || (!safeCallCount && !safeItemCount)) return false;

  const safeTier = normalizeAttributionTier(tier);
  const safeSource = normalizeAttributionSource(source);
  const safeBucket = normalizeAccountCountBucket(accountCountBucket);
  const dayKey = toIsoDayKey(at);

  try {
    await Promise.all(
      normalizedDatasets.map((dataset) =>
        db.prepare(
          `INSERT INTO plaid_usage_attribution_daily (
             day_key,
             tier,
             source,
             dataset,
             call_count,
             item_count,
             account_count_bucket
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(day_key, tier, source, dataset, account_count_bucket) DO UPDATE SET
             call_count = plaid_usage_attribution_daily.call_count + excluded.call_count,
             item_count = plaid_usage_attribution_daily.item_count + excluded.item_count,
             updated_at = CURRENT_TIMESTAMP`
        ).bind(
          dayKey,
          safeTier,
          safeSource,
          dataset,
          safeCallCount,
          safeItemCount,
          safeBucket
        ).run()
      )
    );
    return true;
  } catch {
    return false;
  }
}

export function summarizePlaidRoi({
  pricing = DEFAULT_PLAID_PRICING,
  usageRows = [],
  attributionRows = [],
  attributionStatus = "available",
  attributionUnavailableReason,
  syncRows = [],
  plaidItems = [],
  telemetryRows = [],
  outcomeJoinFeasibility = null,
  aiCostRelationshipFeasibility = null,
  days = 30,
} = {}) {
  const activeItems = (plaidItems || []).filter((item) => item?.user_id && item?.item_id);
  const userInstitutionCounts = new Map();
  for (const item of activeItems) {
    userInstitutionCounts.set(
      item.user_id,
      (userInstitutionCounts.get(item.user_id) || 0) + 1
    );
  }

  const activeItemIds = new Set(activeItems.map((item) => `${item.user_id}::${item.item_id}`));
  const accountMix = {
    totalAccounts: 0,
    transactionPricedAccounts: 0,
    recurringPricedAccounts: 0,
    liabilityPricedAccounts: 0,
  };

  for (const row of syncRows || []) {
    const itemKey = `${row?.user_id || ""}::${row?.item_id || ""}`;
    if (!activeItemIds.has(itemKey)) continue;
    const parsed = parseStoredJson(row?.balances_json, {});
    const accounts = Array.isArray(parsed?.accounts) ? parsed.accounts : [];
    for (const account of accounts) {
      accountMix.totalAccounts += 1;
      const classified = classifyPlaidAccount(account);
      if (classified.transactionPriced) accountMix.transactionPricedAccounts += 1;
      if (classified.recurringPriced) accountMix.recurringPricedAccounts += 1;
      if (classified.liabilityPriced) accountMix.liabilityPricedAccounts += 1;
    }
  }

  const usageTotals = {
    balanceCalls: 0,
    transactionRefreshCalls: 0,
    liabilityCalls: 0,
  };
  const sourceTotals = new Map();
  for (const row of usageRows || []) {
    usageTotals.balanceCalls += Number(row?.balance_calls || 0);
    usageTotals.transactionRefreshCalls += Number(row?.transaction_refresh_calls || 0);
    usageTotals.liabilityCalls += Number(row?.liability_calls || 0);
    const source = String(row?.source || "unknown");
    const current = sourceTotals.get(source) || {
      balanceCalls: 0,
      transactionRefreshCalls: 0,
      liabilityCalls: 0,
    };
    current.balanceCalls += Number(row?.balance_calls || 0);
    current.transactionRefreshCalls += Number(row?.transaction_refresh_calls || 0);
    current.liabilityCalls += Number(row?.liability_calls || 0);
    sourceTotals.set(source, current);
  }

  const linkedUsers = userInstitutionCounts.size;
  const linkedInstitutions = activeItems.length;
  const avgInstitutionsPerLinkedUser = linkedUsers > 0 ? linkedInstitutions / linkedUsers : 0;

  const variableCost = {
    balanceCalls: roundCurrency(usageTotals.balanceCalls * pricing.balanceCall),
    transactionRefreshCalls: roundCurrency(usageTotals.transactionRefreshCalls * pricing.transactionsRefreshCall),
    liabilityCalls: 0,
  };
  const variableCostTotal = roundCurrency(
    variableCost.balanceCalls + variableCost.transactionRefreshCalls + variableCost.liabilityCalls
  );

  const subscriptionCost = {
    transactionsAccounts: roundCurrency(accountMix.transactionPricedAccounts * pricing.transactionsAccountMonth),
    recurringTransactionsAccounts: roundCurrency(accountMix.recurringPricedAccounts * pricing.recurringTransactionsAccountMonth),
    liabilitiesAccounts: roundCurrency(accountMix.liabilityPricedAccounts * pricing.liabilitiesAccountMonth),
  };
  const subscriptionCostTotal = roundCurrency(
    subscriptionCost.transactionsAccounts +
      subscriptionCost.recurringTransactionsAccounts +
      subscriptionCost.liabilitiesAccounts
  );

  const projected30DayTotal = roundCurrency(variableCostTotal + subscriptionCostTotal);
  const projected30DayCostPerLinkedUser = roundCurrency(
    linkedUsers > 0 ? projected30DayTotal / linkedUsers : 0
  );
  const projected30DayCostPerInstitution = roundCurrency(
    linkedInstitutions > 0 ? projected30DayTotal / linkedInstitutions : 0
  );

  return {
    days,
    linkedUsers,
    linkedInstitutions,
    avgInstitutionsPerLinkedUser: Number(avgInstitutionsPerLinkedUser.toFixed(2)),
    accountMix,
    usageWindow: {
      balanceCalls: usageTotals.balanceCalls,
      transactionRefreshCalls: usageTotals.transactionRefreshCalls,
      liabilityCalls: usageTotals.liabilityCalls,
      sources: [...sourceTotals.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([source, totals]) => ({ source, ...totals })),
    },
    costEstimate: {
      variable30Day: {
        ...variableCost,
        total: variableCostTotal,
      },
      subscription30DayRunRate: {
        ...subscriptionCost,
        total: subscriptionCostTotal,
      },
      projected30DayTotal,
      projected30DayCostPerLinkedUser,
      projected30DayCostPerInstitution,
    },
    phase0Telemetry: summarizePhase0Telemetry(telemetryRows),
    ledgerPreviewUpgradeCohort: summarizeLedgerPreviewUpgradeCohort(telemetryRows),
    capHitUpgradeCohort: summarizeCapHitUpgradeCohort(telemetryRows),
    refreshDemandEngagementCohort: summarizeRefreshDemandEngagementCohort(telemetryRows),
    staleReconnectFrictionCohort: summarizeStaleReconnectFrictionCohort(telemetryRows),
    plaidLinkedManualOnlyCohort: summarizePlaidLinkedManualOnlyCohort(telemetryRows),
    outcomeJoinFeasibility: outcomeJoinFeasibility || {
      status: "empty",
      plaidTelemetryEvents: 0,
      plaidTelemetryDevices: 0,
      mappedDevices: 0,
      unmappedDevices: 0,
      mappedActors: 0,
      joinCoverageRate: 0,
      upgradeProxyEvents: 0,
      upgradeProxyDevices: 0,
    },
    phase0CostAttribution: summarizePlaidCostAttribution({ pricing, usageRows }),
    phase1CostAttribution: summarizePlaidUsageAttribution({
      pricing,
      attributionRows,
      status: attributionStatus,
      reason: attributionUnavailableReason,
    }),
    aiUsageCostJoin: aiCostRelationshipFeasibility || {
      status: "unavailable",
      reason: "AI cost is summarized separately by /api/admin/usage-roi; no Plaid-to-AI causal join table exists.",
      aiUsageRows: 0,
      mappedActorCoverage: {
        plaidTelemetryDevices: 0,
        mappedPlaidDevices: 0,
        mappedPlaidActors: 0,
        aiUsageActors: 0,
        joinableActors: 0,
        coverageRate: 0,
      },
      joinablePlaidCohorts: [],
      unavailable: {
        causalJoin: "unavailable: no durable Plaid-to-AI causal attribution table exists",
      },
    },
  };
}

export async function loadPlaidRoiSummary(db, env, { days = 30 } = {}) {
  if (!db) {
    return summarizePlaidRoi({
      pricing: getPlaidPricing(env),
      usageRows: [],
      syncRows: [],
      plaidItems: [],
      days,
    });
  }

  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - (safeDays - 1));
  const sinceDayKey = toIsoDayKey(since);

  let telemetryRows = [];
  let attributionStatus = "available";
  let attributionUnavailableReason = "";
  let identityAliasStatus = "available";
  let identityAliasUnavailableReason = "";
  let aiUsageStatus = "available";
  let aiUsageUnavailableReason = "";
  const telemetryPromise = db.prepare(
    `SELECT event_name, event_type, device_id, created_at, context_json
       FROM telemetry_events
      WHERE created_at >= datetime('now', ?)
      ORDER BY created_at DESC`
  ).bind(`-${safeDays} days`).all().catch((error) => {
    const message = String(error?.message || "");
    if (message.includes("no such table: telemetry_events")) {
      return { results: [] };
    }
    throw error;
  });

  const attributionPromise = db.prepare(
    `SELECT day_key, tier, source, dataset, call_count, item_count, account_count_bucket
       FROM plaid_usage_attribution_daily
      WHERE day_key >= ?
      ORDER BY day_key DESC, tier ASC, source ASC, dataset ASC, account_count_bucket ASC`
  ).bind(sinceDayKey).all().catch((error) => {
    const message = String(error?.message || "");
    if (message.includes("no such table: plaid_usage_attribution_daily")) {
      attributionStatus = "unavailable";
      attributionUnavailableReason = "plaid_usage_attribution_daily table is not present in the active database";
      return { results: [] };
    }
    throw error;
  });

  const identityAliasPromise = db.prepare(
    `SELECT alias_hash, actor_id
       FROM identity_actor_aliases
      WHERE alias_type = 'device'`
  ).bind().all().catch((error) => {
    const message = String(error?.message || "");
    if (message.includes("no such table: identity_actor_aliases")) {
      identityAliasStatus = "unavailable";
      identityAliasUnavailableReason = "identity_actor_aliases table is not present in the active database";
      return { results: [] };
    }
    throw error;
  });

  const aiUsagePromise = db.prepare(
    `SELECT day_key, user_id, feature, provider, model, request_count, prompt_tokens, completion_tokens, success_count, error_count
       FROM ai_usage_daily
      WHERE day_key >= ?
      ORDER BY day_key DESC, user_id ASC, feature ASC, provider ASC, model ASC`
  ).bind(sinceDayKey).all().catch((error) => {
    const message = String(error?.message || "");
    if (message.includes("no such table: ai_usage_daily")) {
      aiUsageStatus = "unavailable";
      aiUsageUnavailableReason = "ai_usage_daily table is not present in the active database";
      return { results: [] };
    }
    throw error;
  });

  const [{ results: usageRows }, { results: syncRows }, { results: plaidItems }, telemetryResult, attributionResult, identityAliasResult, aiUsageResult] = await Promise.all([
    db.prepare(
      `SELECT day_key, user_id, item_id, source, balance_calls, transaction_refresh_calls, liability_calls
         FROM plaid_usage_daily
        WHERE day_key >= ?
        ORDER BY day_key DESC, user_id ASC, item_id ASC, source ASC`
    ).bind(sinceDayKey).all(),
    db.prepare(
      `SELECT user_id, item_id, balances_json
         FROM sync_data`
    ).bind().all(),
    db.prepare("SELECT user_id, item_id FROM plaid_items").bind().all(),
    telemetryPromise,
    attributionPromise,
    identityAliasPromise,
    aiUsagePromise,
  ]);
  telemetryRows = telemetryResult?.results || [];
  const outcomeJoinFeasibility = await summarizePlaidOutcomeJoinFeasibility({
    telemetryRows,
    identityAliasRows: identityAliasResult?.results || [],
    identityAliasStatus,
    identityAliasUnavailableReason,
    env,
  });
  const aiCostRelationshipFeasibility = await summarizeAiCostRelationshipFeasibility({
    telemetryRows,
    aiUsageRows: aiUsageResult?.results || [],
    aiUsageStatus,
    aiUsageUnavailableReason,
    identityAliasRows: identityAliasResult?.results || [],
    identityAliasStatus,
    identityAliasUnavailableReason,
    env,
  });

  return summarizePlaidRoi({
    pricing: getPlaidPricing(env),
    usageRows: usageRows || [],
    attributionRows: attributionResult?.results || [],
    attributionStatus,
    attributionUnavailableReason,
    syncRows: syncRows || [],
    plaidItems: plaidItems || [],
    telemetryRows,
    outcomeJoinFeasibility,
    aiCostRelationshipFeasibility,
    days: safeDays,
  });
}
