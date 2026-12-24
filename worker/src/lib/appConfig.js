import {
  FREE_MODEL_ID,
  PRO_PRIMARY_MODEL_ID,
  canonicalizeModelId,
} from "./quota.js";
import { sanitizeServiceNotices } from "../../../shared/serviceNotices.js";
import { COMPETITIVE_NOTIFICATION_RULES } from "./competitiveNotificationRules.js";

const DEFAULT_APP_CONFIG = Object.freeze({
  schemaVersion: 2,
  configVersion: "worker-2026-07-09.1",
  generatedAt: "2026-07-09T21:42:00.000Z",
  applyMode: "next_app_restart",
  flags: {
    valueProof: { enabled: true, killSwitch: false },
    paywallProofLed: { enabled: true, killSwitch: false },
    notificationRules: { enabled: false, killSwitch: false },
    referralOfferCodes: { enabled: false, killSwitch: false },
    freeRewardOfferLimit: { enabled: false, killSwitch: false },
    winbackNotifications: { enabled: false, killSwitch: false },
  },
  experiments: {
    paywallProofLed: { enabled: true, rolloutPct: 100, salt: "proof-led-2026-06-14" },
    freeRewardOfferLimit: {
      enabled: false,
      rolloutPct: 0,
      salt: "reward-offer-stage2-2026-06-29",
      eligibleAfter: "",
    },
  },
  paywall: {
    applyMode: "next_app_restart",
    layoutVariant: "proof_led",
    headline: "Your tracked value: {amount}.",
    subheadline: "See what Catalyst identified, then decide whether Pro’s extra audit, rewards, and planning capacity is worth it.",
    featureOrder: ["audit", "negotiation", "rewards", "privacy"],
    proofThresholds: {
      minRewardsCents: 500,
      minSavingsCents: 500,
    },
  },
  valueProof: {
    applyMode: "hot",
    enabled: true,
    minDisplayCents: 100,
    copyTemplates: {
      dashboard: "Tracked value identified: {amount}",
      paywall: "Your tracked value: {amount}.",
      results: "Tracked value identified: {amount}",
    },
  },
  education: {
    applyMode: "next_app_restart",
    methodTitle: "A repeatable loop for finding and keeping value.",
    guideIntro:
      "Catalyst turns the details you choose to add into a private audit, a short list of moves, and a record of what changed.",
    methodSteps: [
      {
        title: "Brief",
        body: "Audit the accounts, cards, recurring costs, and goals you choose to track.",
      },
      {
        title: "Act",
        body: "Review the highest-value move Catalyst surfaces, then choose what fits your real life.",
      },
      {
        title: "Repeat",
        body: "Record outcomes and refresh when your money changes so the next audit has better context.",
      },
    ],
    tips: {},
  },
  notifications: {
    plaidSyncReady: {
      enabled: true,
      id: 5002,
      title: "Plaid Sync Ready",
      bodySingular: "Your linked bank is ready for another live balance refresh. Open Catalyst Cash to update your Money Snapshot.",
      bodyPlural: "{count} linked banks are ready for another live balance refresh. Open Catalyst Cash to update your Money Snapshot.",
      route: "portfolio",
      iconColor: "#2ECC71",
      minDelayMinutes: 5,
    },
    rules: {
      plaidSyncReady: {
        enabled: true,
        minQuietHours: 4,
        maxPerDay: 1,
        maxPerWeek: 5,
      },
      renewalPriceRise: {
        enabled: false,
        id: 6101,
        title: "Bill Change Coming Up",
        body: "A larger tracked bill is due soon. Review its timing in Bills so your cash plan stays comfortable.",
        route: "cashflow",
        iconColor: "#E0A84D",
        minDelayMinutes: 5,
        minQuietHours: 24,
        maxPerDay: 1,
        maxPerWeek: 5,
        daysBefore: 7,
        minAmountCents: 25000,
      },
      rewardCapNearing: {
        enabled: false,
        id: 6102,
        title: "Reward Cap Nearly Used",
        body: "Review Rewards before your next purchase so the rest of your spending stays on the best card.",
        route: "portfolio",
        iconColor: "#2ECC71",
        minDelayMinutes: 5,
        minQuietHours: 24,
        maxPerDay: 1,
        maxPerWeek: 5,
        thresholdPct: 85,
      },
      signupBonusDeadline: {
        enabled: false,
        id: 6103,
        title: "Signup Bonus Deadline",
        body: "Review your bonus plan now and decide whether the remaining spend still fits your budget.",
        route: "portfolio",
        iconColor: "#4F8DF7",
        minDelayMinutes: 5,
        minQuietHours: 24,
        maxPerDay: 1,
        maxPerWeek: 5,
        daysBefore: 21,
      },
      loyaltyExpiry: {
        enabled: false,
        id: 6108,
        title: "Points Expiring",
        body: "Review the activity estimate in Rewards and choose the simplest way to keep the balance active.",
        route: "portfolio",
        iconColor: "#7B69D8",
        minDelayMinutes: 5,
        minQuietHours: 24,
        maxPerDay: 1,
        maxPerWeek: 5,
        daysBefore: 30,
      },
      ...COMPETITIVE_NOTIFICATION_RULES,
    },
  },
});
const AI_MODEL_ALLOWLIST = Object.freeze([FREE_MODEL_ID, PRO_PRIMARY_MODEL_ID]);
const DEFAULT_BACKEND_POLICY = Object.freeze({
  aiRouting: {
    state: "backend_canonical",
    provider: "openai",
    freeModel: FREE_MODEL_ID,
    proDefaultModel: PRO_PRIMARY_MODEL_ID,
    structuredAuditModel: PRO_PRIMARY_MODEL_ID,
    promptSource: "server",
    clientSystemPromptAllowed: false,
    allowedModels: AI_MODEL_ALLOWLIST,
  },
  rewardPolicy: {
    state: "signed_catalog_ota",
    catalogApplyMode: "next_app_restart",
    publicCatalogMaxAgeDays: 90,
    welcomeBonusMaxVerifiedAgeDays: 65,
    pruneExpiredPublicOffers: true,
    pruneNotYetStartedPublicOffers: true,
    pruneExpiredWelcomeBonuses: true,
    pruneNotYetStartedWelcomeBonuses: true,
    rewardRateChangesRequirePrimarySource: true,
    rewardRatesApplyMode: "signed_catalog_next_app_restart",
  },
  brandResolution: {
    state: "worker_canonical",
    imageProvider: "logo-dev",
    backendDomainOverrides: true,
    backendAliases: true,
    backendBlocklist: true,
    peerTransferImagesBlocked: true,
    overrideEnvKeys: ["BRAND_DOMAIN_OVERRIDES", "BRAND_DOMAIN_MAP"],
  },
});
const APP_CONFIG_ROUTES = new Set(["dashboard", "cashflow", "audit", "portfolio", "chat", "settings", "history", "results", "input"]);
const APP_CONFIG_APPLY_MODES = new Set(["next_app_restart", "hot"]);
const APP_CONFIG_PAYWALL_LAYOUTS = new Set(["feature_led", "proof_led"]);
const APP_CONFIG_PAYWALL_FEATURES = new Set(["value_proof", "audit", "negotiation", "rewards", "privacy"]);

function cleanConfigString(value, fallback = "", maxLength = 220) {
  const text = Array.from(String(value ?? ""))
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return (text || fallback).slice(0, maxLength);
}

function cleanConfigBoolean(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function cleanConfigInteger(value, fallback, { min = 1, max = 999999 } = {}) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

function cleanConfigClampedInteger(value, fallback, { min = 0, max = 100 } = {}) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function cleanConfigHexColor(value, fallback) {
  const text = String(value || "").trim();
  return /^#[0-9A-Fa-f]{6}$/.test(text) ? text : fallback;
}

function cleanConfigApplyMode(value, fallback = DEFAULT_APP_CONFIG.applyMode) {
  const mode = cleanConfigString(value, fallback, 40);
  return APP_CONFIG_APPLY_MODES.has(mode) ? mode : fallback;
}

function cleanConfigStringArray(value, fallback = [], { maxItems = 40, maxLength = 80 } = {}) {
  if (!Array.isArray(value)) return [...fallback];
  const cleanValues = [];
  const seen = new Set();
  for (const item of value) {
    const cleaned = cleanConfigString(item, "", maxLength);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    cleanValues.push(cleaned);
    if (cleanValues.length >= maxItems) break;
  }
  return cleanValues.length ? cleanValues : [...fallback];
}

function cleanConfigModel(value, fallback) {
  const model = canonicalizeModelId(cleanConfigString(value, fallback, 80));
  return AI_MODEL_ALLOWLIST.includes(model) ? model : fallback;
}

function sanitizePlaidSyncReadyConfig(value = {}) {
  const fallback = DEFAULT_APP_CONFIG.notifications.plaidSyncReady;
  const route = cleanConfigString(value.route, fallback.route, 32);
  return {
    enabled: cleanConfigBoolean(value.enabled, fallback.enabled),
    id: cleanConfigInteger(value.id, fallback.id),
    title: cleanConfigString(value.title, fallback.title, 64),
    bodySingular: cleanConfigString(value.bodySingular, fallback.bodySingular),
    bodyPlural: cleanConfigString(value.bodyPlural, fallback.bodyPlural),
    route: APP_CONFIG_ROUTES.has(route) ? route : fallback.route,
    iconColor: cleanConfigHexColor(value.iconColor, fallback.iconColor),
    minDelayMinutes: cleanConfigInteger(value.minDelayMinutes, fallback.minDelayMinutes, { min: 1, max: 10080 }),
  };
}

function sanitizeAppFlagsConfig(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(
    Object.entries(DEFAULT_APP_CONFIG.flags).map(([name, fallback]) => {
      const flag = source[name] && typeof source[name] === "object" && !Array.isArray(source[name]) ? source[name] : {};
      return [
        name,
        {
          enabled: cleanConfigBoolean(flag.enabled, fallback.enabled),
          killSwitch: cleanConfigBoolean(flag.killSwitch, fallback.killSwitch),
        },
      ];
    })
  );
}

function sanitizeExperimentConfig(value = {}, fallback) {
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const sanitized = {
    enabled: cleanConfigBoolean(config.enabled, fallback.enabled),
    rolloutPct: cleanConfigClampedInteger(config.rolloutPct, fallback.rolloutPct, { min: 0, max: 100 }),
    salt: cleanConfigString(config.salt, fallback.salt, 40),
  };
  if (Object.prototype.hasOwnProperty.call(fallback, "eligibleAfter")) {
    sanitized.eligibleAfter = cleanConfigString(config.eligibleAfter, fallback.eligibleAfter, 40);
  }
  return sanitized;
}

function sanitizeExperimentsConfig(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(
    Object.entries(DEFAULT_APP_CONFIG.experiments).map(([name, fallback]) => [
      name,
      sanitizeExperimentConfig(source[name], fallback),
    ])
  );
}

function sanitizePaywallConfig(value = {}) {
  const fallback = DEFAULT_APP_CONFIG.paywall;
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const layoutVariant = cleanConfigString(config.layoutVariant, fallback.layoutVariant, 40);
  const proofThresholds = config.proofThresholds && typeof config.proofThresholds === "object" && !Array.isArray(config.proofThresholds)
    ? config.proofThresholds
    : {};
  const featureOrder = cleanConfigStringArray(config.featureOrder, fallback.featureOrder, { maxItems: 12, maxLength: 48 }).filter((id) =>
    APP_CONFIG_PAYWALL_FEATURES.has(id)
  );
  return {
    applyMode: "next_app_restart",
    layoutVariant: APP_CONFIG_PAYWALL_LAYOUTS.has(layoutVariant) ? layoutVariant : fallback.layoutVariant,
    headline: cleanConfigString(config.headline, fallback.headline, 96),
    subheadline: cleanConfigString(config.subheadline, fallback.subheadline, 160),
    featureOrder: featureOrder.length ? featureOrder : [...fallback.featureOrder],
    proofThresholds: {
      minRewardsCents: cleanConfigInteger(proofThresholds.minRewardsCents, fallback.proofThresholds.minRewardsCents, { min: 0, max: 1000000 }),
      minSavingsCents: cleanConfigInteger(proofThresholds.minSavingsCents, fallback.proofThresholds.minSavingsCents, { min: 0, max: 1000000 }),
    },
  };
}

function sanitizeValueProofConfig(value = {}) {
  const fallback = DEFAULT_APP_CONFIG.valueProof;
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const copyTemplates = config.copyTemplates && typeof config.copyTemplates === "object" && !Array.isArray(config.copyTemplates)
    ? config.copyTemplates
    : {};
  return {
    applyMode: cleanConfigApplyMode(config.applyMode, fallback.applyMode),
    enabled: cleanConfigBoolean(config.enabled, fallback.enabled),
    minDisplayCents: cleanConfigInteger(config.minDisplayCents, fallback.minDisplayCents, { min: 0, max: 1000000 }),
    copyTemplates: {
      dashboard: cleanConfigString(copyTemplates.dashboard, fallback.copyTemplates.dashboard, 160),
      paywall: cleanConfigString(copyTemplates.paywall, fallback.copyTemplates.paywall, 160),
      results: cleanConfigString(copyTemplates.results, fallback.copyTemplates.results, 160),
    },
  };
}

const EDUCATION_TIP_KEY_PATTERN = /^[a-zA-Z0-9_.:-]{1,40}$/;
const EDUCATION_CLAIM_BLOCKLIST = /(?:\$|\bguarantee(?:d|s)?\b|\b\d+(?:\.\d+)?\s*%|\b\d+(?:\.\d{2})?\s*(?:dollars?|bucks?|cents?)\b|\b\d+(?:\.\d{2})?\s*(?:\/|per\s+)(?:mo|month|yr|year)\b)/i;

function cleanEducationString(value, fallback = "", maxLength = 220) {
  const cleaned = cleanConfigString(value, fallback, maxLength);
  return EDUCATION_CLAIM_BLOCKLIST.test(cleaned) ? fallback : cleaned;
}

function sanitizeEducationStep(value = {}, fallback) {
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    title: cleanEducationString(config.title, fallback.title, 48),
    body: cleanEducationString(config.body, fallback.body, 180),
  };
}

function sanitizeEducationTips(value = {}, fallback = DEFAULT_APP_CONFIG.education.tips) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const tips = {};
  for (const [rawKey, rawValue] of Object.entries(source)) {
    const key = String(rawKey || "").trim().slice(0, 40);
    if (!EDUCATION_TIP_KEY_PATTERN.test(key)) continue;
    const fallbackValue = typeof fallback[key] === "string" ? fallback[key] : "";
    const tip = cleanEducationString(rawValue, fallbackValue, 160);
    if (!tip) continue;
    tips[key] = tip;
    if (Object.keys(tips).length >= 12) break;
  }
  return tips;
}

function sanitizeEducationConfig(value = {}) {
  const fallback = DEFAULT_APP_CONFIG.education;
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const methodSteps = Array.isArray(config.methodSteps) ? config.methodSteps : [];
  return {
    applyMode: "next_app_restart",
    methodTitle: cleanEducationString(config.methodTitle, fallback.methodTitle, 96),
    guideIntro: cleanEducationString(config.guideIntro, fallback.guideIntro, 220),
    methodSteps: fallback.methodSteps.map((stepFallback, index) => sanitizeEducationStep(methodSteps[index], stepFallback)),
    tips: sanitizeEducationTips(config.tips, fallback.tips),
  };
}

function sanitizeNotificationRuleConfig(value = {}, fallback) {
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const quietHours = cleanConfigInteger(config.minQuietHours, fallback.minQuietHours, { min: 0, max: 168 });
  const maxPerDay = cleanConfigInteger(config.maxPerDay, fallback.maxPerDay, { min: 0, max: fallback.maxPerDay });
  const maxPerWeek = cleanConfigInteger(config.maxPerWeek, fallback.maxPerWeek, { min: 0, max: fallback.maxPerWeek });
  const route = cleanConfigString(config.route, fallback.route, 32);
  const base = {
    enabled: cleanConfigBoolean(config.enabled, fallback.enabled),
    minQuietHours: Math.max(quietHours, fallback.minQuietHours),
    maxPerDay: Math.min(maxPerDay, fallback.maxPerDay),
    maxPerWeek: Math.min(maxPerWeek, fallback.maxPerWeek),
  };
  if (fallback.id != null) {
    base.id = cleanConfigInteger(config.id, fallback.id, { min: 1, max: 999999 });
    base.title = cleanConfigString(config.title, fallback.title, 64);
    base.body = cleanConfigString(config.body, fallback.body, 220);
    base.route = APP_CONFIG_ROUTES.has(route) ? route : fallback.route;
    base.iconColor = cleanConfigHexColor(config.iconColor, fallback.iconColor);
    base.minDelayMinutes = cleanConfigInteger(config.minDelayMinutes, fallback.minDelayMinutes, { min: fallback.minDelayMinutes, max: 10080 });
  }
  if (fallback.daysBefore != null) {
    const daysBefore = cleanConfigInteger(config.daysBefore, fallback.daysBefore, { min: 0, max: fallback.daysBefore });
    base.daysBefore = Math.min(daysBefore, fallback.daysBefore);
  }
  if (fallback.minAmountCents != null) {
    const minAmountCents = cleanConfigInteger(config.minAmountCents, fallback.minAmountCents, { min: 0, max: 10000000 });
    base.minAmountCents = Math.max(minAmountCents, fallback.minAmountCents);
  }
  if (fallback.thresholdPct != null) {
    const thresholdPct = cleanConfigInteger(config.thresholdPct, fallback.thresholdPct, { min: 0, max: 100 });
    base.thresholdPct = Math.max(thresholdPct, fallback.thresholdPct);
  }
  return base;
}

function sanitizeNotificationRulesConfig(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(
    Object.entries(DEFAULT_APP_CONFIG.notifications.rules).map(([name, fallback]) => [name, sanitizeNotificationRuleConfig(source[name], fallback)])
  );
}

function parseJsonEnv(value) {
  if (!value || typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function sanitizeAiRoutingConfig(value = {}, env = {}) {
  const fallback = DEFAULT_BACKEND_POLICY.aiRouting;
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const freeModel = cleanConfigModel(config.freeModel || env.FREE_MODEL_ID, fallback.freeModel);
  const proDefaultModel = cleanConfigModel(config.proDefaultModel || config.proModel || env.PRO_DEFAULT_MODEL_ID, fallback.proDefaultModel);
  const structuredAuditModel = cleanConfigModel(config.structuredAuditModel || config.auditModel || env.AUDIT_MODEL, fallback.structuredAuditModel);
  const allowedModels = cleanConfigStringArray(config.allowedModels, fallback.allowedModels)
    .map((model) => canonicalizeModelId(model))
    .filter((model) => AI_MODEL_ALLOWLIST.includes(model));
  return {
    state: cleanConfigString(config.state, fallback.state, 40),
    provider: cleanConfigString(config.provider, fallback.provider, 40) === "openai" ? "openai" : fallback.provider,
    freeModel,
    proDefaultModel,
    structuredAuditModel,
    promptSource: cleanConfigString(config.promptSource, fallback.promptSource, 40) === "server" ? "server" : fallback.promptSource,
    clientSystemPromptAllowed: cleanConfigBoolean(config.clientSystemPromptAllowed, fallback.clientSystemPromptAllowed),
    allowedModels: allowedModels.length ? Array.from(new Set(allowedModels)) : [...fallback.allowedModels],
  };
}

function sanitizeRewardPolicyConfig(value = {}) {
  const fallback = DEFAULT_BACKEND_POLICY.rewardPolicy;
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    state: cleanConfigString(config.state, fallback.state, 40),
    catalogApplyMode: cleanConfigString(config.catalogApplyMode, fallback.catalogApplyMode, 40),
    publicCatalogMaxAgeDays: cleanConfigInteger(config.publicCatalogMaxAgeDays, fallback.publicCatalogMaxAgeDays, { min: 1, max: 365 }),
    welcomeBonusMaxVerifiedAgeDays: cleanConfigInteger(config.welcomeBonusMaxVerifiedAgeDays, fallback.welcomeBonusMaxVerifiedAgeDays, { min: 1, max: 365 }),
    pruneExpiredPublicOffers: cleanConfigBoolean(config.pruneExpiredPublicOffers, fallback.pruneExpiredPublicOffers),
    pruneNotYetStartedPublicOffers: cleanConfigBoolean(config.pruneNotYetStartedPublicOffers, fallback.pruneNotYetStartedPublicOffers),
    pruneExpiredWelcomeBonuses: cleanConfigBoolean(config.pruneExpiredWelcomeBonuses, fallback.pruneExpiredWelcomeBonuses),
    pruneNotYetStartedWelcomeBonuses: cleanConfigBoolean(config.pruneNotYetStartedWelcomeBonuses, fallback.pruneNotYetStartedWelcomeBonuses),
    rewardRateChangesRequirePrimarySource: fallback.rewardRateChangesRequirePrimarySource,
    rewardRatesApplyMode: cleanConfigString(config.rewardRatesApplyMode, fallback.rewardRatesApplyMode, 40),
  };
}

function sanitizeBrandResolutionConfig(value = {}) {
  const fallback = DEFAULT_BACKEND_POLICY.brandResolution;
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    state: cleanConfigString(config.state, fallback.state, 40),
    imageProvider: cleanConfigString(config.imageProvider, fallback.imageProvider, 40),
    backendDomainOverrides: cleanConfigBoolean(config.backendDomainOverrides, fallback.backendDomainOverrides),
    backendAliases: cleanConfigBoolean(config.backendAliases, fallback.backendAliases),
    backendBlocklist: cleanConfigBoolean(config.backendBlocklist, fallback.backendBlocklist),
    peerTransferImagesBlocked: cleanConfigBoolean(config.peerTransferImagesBlocked, fallback.peerTransferImagesBlocked),
    overrideEnvKeys: cleanConfigStringArray(config.overrideEnvKeys, fallback.overrideEnvKeys, { maxItems: 6, maxLength: 40 }),
  };
}

export function buildAppConfig(env = {}) {
  const override = parseJsonEnv(env.APP_CONFIG_JSON);
  const aiRoutingOverride = parseJsonEnv(env.AI_ROUTING_JSON);
  const rewardPolicyOverride = parseJsonEnv(env.REWARD_POLICY_JSON);
  const brandResolutionOverride = parseJsonEnv(env.BRAND_RESOLUTION_CONFIG_JSON);
  const appConfig = override?.appConfig && typeof override.appConfig === "object" ? override.appConfig : override;
  const notifications = appConfig?.notifications && typeof appConfig.notifications === "object" ? appConfig.notifications : {};
  return {
    schemaVersion: 2,
    configVersion: cleanConfigString(appConfig?.configVersion || appConfig?.version || env.APP_CONFIG_VERSION, DEFAULT_APP_CONFIG.configVersion, 80),
    generatedAt: cleanConfigString(appConfig?.generatedAt || new Date().toISOString(), DEFAULT_APP_CONFIG.generatedAt, 40),
    applyMode: cleanConfigApplyMode(appConfig?.applyMode, DEFAULT_APP_CONFIG.applyMode),
    flags: sanitizeAppFlagsConfig(appConfig?.flags),
    experiments: sanitizeExperimentsConfig(appConfig?.experiments),
    paywall: sanitizePaywallConfig(appConfig?.paywall),
    valueProof: sanitizeValueProofConfig(appConfig?.valueProof),
    education: sanitizeEducationConfig(appConfig?.education),
    notices: sanitizeServiceNotices(appConfig?.notices),
    notifications: {
      plaidSyncReady: sanitizePlaidSyncReadyConfig(notifications.plaidSyncReady),
      rules: sanitizeNotificationRulesConfig(notifications.rules),
    },
    aiRouting: sanitizeAiRoutingConfig(appConfig?.aiRouting || aiRoutingOverride, env),
    rewardPolicy: sanitizeRewardPolicyConfig(appConfig?.rewardPolicy || rewardPolicyOverride),
    brandResolution: sanitizeBrandResolutionConfig(appConfig?.brandResolution || brandResolutionOverride),
  };
}
