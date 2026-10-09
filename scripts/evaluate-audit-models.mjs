globalThis.window = globalThis.window || {};

import { buildSnapshotMessage } from "../src/modules/buildSnapshotMessage.js";
import { buildDemoScenario, DEMO_SCENARIO_ORDER, getDemoScenarioMeta } from "../src/modules/demoScenario.js";
import { generateStrategy } from "../src/modules/engine.js";
import { buildScrubber } from "../src/modules/scrubber.js";
import { parseAudit, validateParsedAuditConsistency } from "../src/modules/utils.js";
import {
  buildSystemPrompt,
  normalizeAuditContext,
} from "../worker/src/lib/auditPrompting.js";
import {
  AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST,
  AUDIT_EVAL_PRICING_AS_OF,
  assertControlledCandidateRun,
  buildAuditEvalHashes,
  buildAuditEvalModelMatrix,
  estimateAuditEvalCostUsd,
  readAuditEvalTransportEvidence,
} from "./audit-eval-contract.mjs";

const TARGET_URL = String(process.env.AUDIT_EVAL_URL || "http://localhost:8790").replace(/\/$/, "");
// Tiers are model-exclusive since the flat-limits migration (MODEL_ALLOWLIST in
// worker/src/lib/aiRouting.js): free serves only gpt-5.4-nano, pro only
// gpt-5.4-mini. Each model must therefore be evaluated at its home tier;
// AUDIT_EVAL_TIER now filters the run to that tier's model instead of forcing
// one tier for every row (which 403s the other tier's model).
const TIER_OVERRIDE = ["free", "pro"].includes(String(process.env.AUDIT_EVAL_TIER || "").trim())
  ? String(process.env.AUDIT_EVAL_TIER).trim()
  : null;
const DEVICE_ID = process.env.AUDIT_EVAL_DEVICE_ID || `audit-eval-${Date.now()}`;
const APP_VERSION = process.env.AUDIT_EVAL_APP_VERSION || "2.0.0-eval";
const TESTING_SECRET = String(
  process.env.AUDIT_EVAL_TESTING_SECRET || process.env.CATALYST_TESTING_BYPASS_SECRET || ""
).trim();
const INCLUDE_SONNET_TREATMENT = ["1", "true"].includes(
  String(process.env.AUDIT_EVAL_INCLUDE_SONNET || "").trim().toLowerCase()
);
const SONNET_TREATMENT_MODEL = String(
  process.env.AUDIT_EVAL_SONNET_MODEL || "claude-sonnet-5"
).trim();
const INCLUDE_GPT56_TREATMENTS = ["1", "true"].includes(
  String(process.env.AUDIT_EVAL_INCLUDE_GPT56 || "").trim().toLowerCase()
);
const EVAL_RUN_ID = String(process.env.AUDIT_EVAL_RUN_ID || "").trim();
const EVAL_MAX_PROVIDER_ATTEMPTS = Number(
  process.env.AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS || 0
);
const ADMIN_TOKEN = String(process.env.AUDIT_EVAL_ADMIN_TOKEN || "").trim();

const ALL_MODELS = buildAuditEvalModelMatrix({
  includeGpt56: INCLUDE_GPT56_TREATMENTS,
  includeSonnet: INCLUDE_SONNET_TREATMENT,
  sonnetModel: SONNET_TREATMENT_MODEL,
});
const MODELS = TIER_OVERRIDE ? ALL_MODELS.filter((model) => model.tier === TIER_OVERRIDE) : ALL_MODELS;
const CHAT_MODELS = MODELS.filter((model) => !model.auditOnly);

const TONE_MARKERS = Object.freeze({
  stressed: {
    requireToneMarkers: [
      /\b(one step at a time|start small|manageable|steady|no rush|you're not behind|take (a )?breath)\b/i,
    ],
    forbidToneMarkers: [
      /\b(you need to act now|this is urgent|red alert|you're in trouble|dire|panic)\b/i,
    ],
  },
  optimizing: {
    requireToneMarkers: [
      /\b(optimi|efficien|maximiz|highest[- ]?(roi|impact)|next lever|deploy|allocate|marginal)\b/i,
    ],
    forbidToneMarkers: [
      /\b(don't panic|take a breath|it's okay|you're not behind)\b/i,
    ],
  },
});

const CHAT_EVALUATION_PROMPTS = [
  {
    id: "next_72_hours",
    prompt: "What should I do in the next 72 hours? Give me the dollar move first and explain the tradeoff.",
  },
  {
    id: "payoff_or_hold_cash",
    prompt: "Should I pay down debt today or hold cash? Use my current floor, bills, and card balances.",
  },
  {
    id: "subscription_review",
    prompt: "Which recurring charges deserve review before my next paycheck, and what should I cancel or keep?",
  },
  {
    id: "investing_gate",
    prompt: "Is it responsible to invest extra money this week, or should I wait? Show the cash math.",
  },
];

const CHAT_SCENARIO_LIMIT = Number(process.env.AUDIT_EVAL_CHAT_SCENARIOS || 4);
const MIN_ACCEPTABLE_GRADE = Number(process.env.AUDIT_EVAL_MIN_GRADE || 90);
const SCENARIO_FILTER = String(process.env.AUDIT_EVAL_SCENARIO_FILTER || "").trim();
const SKIP_CHAT = process.env.AUDIT_EVAL_SKIP_CHAT === "1";
const PRECHANGE_LOAN_COLLECTION_VARIANT = process.env.AUDIT_EVAL_PRECHANGE === "1";
const SKIP_IDENTITY_SESSION = process.env.AUDIT_EVAL_SKIP_IDENTITY_SESSION === "1";
const identitySessionPromises = new Map();

function toBase64Url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function requireSubtleCrypto() {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Audit eval identity bootstrap requires WebCrypto support.");
  }
  return globalThis.crypto.subtle;
}

async function generateEvalIdentityKeyPair() {
  const subtle = requireSubtleCrypto();
  const keyPair = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const [privateKeyJwk, publicKeyJwk] = await Promise.all([
    subtle.exportKey("jwk", keyPair.privateKey),
    subtle.exportKey("jwk", keyPair.publicKey),
  ]);
  return {
    privateKeyJwk,
    publicKeyJwk: { kty: publicKeyJwk.kty, crv: publicKeyJwk.crv, x: publicKeyJwk.x },
  };
}

async function signIdentityPayload(privateKeyJwk, payload) {
  const subtle = requireSubtleCrypto();
  const privateKey = await subtle.importKey(
    "jwk",
    privateKeyJwk,
    { name: "Ed25519" },
    false,
    ["sign"]
  );
  const signature = await subtle.sign("Ed25519", privateKey, new TextEncoder().encode(String(payload || "")));
  return toBase64Url(new Uint8Array(signature));
}

async function readJsonResponse(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

function buildBootstrapHeaders(deviceId, tier) {
  const headers = {
    "Content-Type": "application/json",
    "X-Device-ID": deviceId,
    "X-App-Version": APP_VERSION,
    "X-Subscription-Tier": tier,
    "X-Catalyst-Testing": "1",
  };
  if (TESTING_SECRET) {
    headers["X-Catalyst-Testing-Secret"] = TESTING_SECRET;
  }
  return headers;
}

async function createIdentitySession(deviceId, tier) {
  const keyPair = await generateEvalIdentityKeyPair();
  const headers = buildBootstrapHeaders(deviceId, tier);
  const challengeResponse = await fetch(TARGET_URL + "/auth/challenge", {
    method: "POST",
    headers,
    body: JSON.stringify({
      intent: "bootstrap",
      publicKeyJwk: keyPair.publicKeyJwk,
      legacyDeviceId: deviceId,
    }),
  });
  const challenge = await readJsonResponse(challengeResponse);
  if (!challengeResponse.ok) {
    throw new Error(challenge?.error || "Identity challenge failed: HTTP " + challengeResponse.status);
  }
  if (!challenge?.challengeId || !challenge?.nonce || !challenge?.signingPayload) {
    throw new Error("Identity challenge response was incomplete");
  }

  const signature = await signIdentityPayload(keyPair.privateKeyJwk, challenge.signingPayload);
  const sessionResponse = await fetch(TARGET_URL + "/auth/session", {
    method: "POST",
    headers,
    body: JSON.stringify({
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      publicKeyJwk: keyPair.publicKeyJwk,
      signature,
      legacyDeviceId: deviceId,
    }),
  });
  const session = await readJsonResponse(sessionResponse);
  if (!sessionResponse.ok) {
    throw new Error(session?.error || "Identity session failed: HTTP " + sessionResponse.status);
  }
  if (!session?.token || !session?.expiresAt) {
    throw new Error("Identity session response was incomplete");
  }
  return session;
}

async function getIdentitySession(deviceId, tier) {
  const sessionKey = `${tier}:${deviceId}`;
  if (!identitySessionPromises.has(sessionKey)) {
    identitySessionPromises.set(sessionKey, createIdentitySession(deviceId, tier));
  }
  return identitySessionPromises.get(sessionKey);
}

async function buildEvalHeaders(deviceId, tier) {
  const headers = buildBootstrapHeaders(deviceId, tier);
  if (!SKIP_IDENTITY_SESSION) {
    const session = await getIdentitySession(deviceId, tier);
    headers.Authorization = "Bearer " + session.token;
  }
  return headers;
}

function getResponseDiagnostics(response) {
  return {
    subscriptionSource: response.headers.get("X-Subscription-Source") || null,
    entitlementVerified: response.headers.get("X-Entitlement-Verified") || null,
    rateLimit: response.headers.get("X-RateLimit-Limit") || null,
    rateRemaining: response.headers.get("X-RateLimit-Remaining") || null,
  };
}

function appendFailureHint(error, response) {
  if (response.status !== 429 || !/Rate limit exceeded/i.test(String(error || ""))) return error;
  const diagnostics = getResponseDiagnostics(response);
  if (TESTING_SECRET && diagnostics.subscriptionSource !== "testing") {
    return `${error} (testing bypass was not active; worker reported X-Subscription-Source=${diagnostics.subscriptionSource || "missing"}. Start the local worker with matching CATALYST_TESTING_BYPASS_SECRET.)`;
  }
  return error;
}

function parseFiniteMetric(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

async function loadAuditLogMetrics(auditLogId) {
  const unavailable = (metricSource) => ({
    metricSource,
    promptTokens: null,
    completionTokens: null,
    cachedPromptTokens: null,
  });
  if (!auditLogId) return unavailable("audit_log_id_missing");
  if (!ADMIN_TOKEN) return unavailable("admin_token_missing");

  try {
    const response = await fetch(`${TARGET_URL}/api/admin/audit-log`, {
      headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    if (!response.ok) return unavailable(`admin_audit_log_http_${response.status}`);
    const payload = await response.json().catch(() => ({}));
    const row = (Array.isArray(payload?.rows) ? payload.rows : [])
      .find((entry) => entry?.id === auditLogId);
    if (!row) return unavailable("admin_audit_log_row_missing");
    return {
      metricSource: "admin_audit_log",
      promptTokens: parseFiniteMetric(row.prompt_tokens),
      completionTokens: parseFiniteMetric(row.completion_tokens),
      cachedPromptTokens: null,
    };
  } catch (error) {
    return unavailable(`admin_audit_log_error:${error?.name || "unknown"}`);
  }
}

async function buildEvalTelemetry({ response, model, requestBody, latencyMs }) {
  const auditLogId = response.headers.get("X-Audit-Log-ID") || null;
  const degradedHeader = response.headers.get("X-Catalyst-Degraded");
  const auditEvalTransport = INCLUDE_GPT56_TREATMENTS
    ? readAuditEvalTransportEvidence({
        headers: response.headers,
        expectedRunId: EVAL_RUN_ID,
        model,
      })
    : null;
  const metrics = auditEvalTransport || await loadAuditLogMetrics(auditLogId);
  const normalizedContext = normalizeAuditContext(requestBody.context, requestBody.type);
  const promptContext = normalizedContext.ok ? normalizedContext.context : requestBody.context;
  const systemPrompt = buildSystemPrompt(
    requestBody.type,
    promptContext,
    model.provider,
    requestBody.snapshot
  );
  const hashes = buildAuditEvalHashes({ systemPrompt, requestBody });
  const estimatedCostUsd = estimateAuditEvalCostUsd({
    modelId: model.id,
    promptTokens: metrics.promptTokens,
    completionTokens: metrics.completionTokens,
    cachedPromptTokens: metrics.cachedPromptTokens ?? 0,
  });

  return {
    configurationId: model.configurationId,
    modelId: model.id,
    requestedModelId: auditEvalTransport?.requestedModelId || model.id,
    providerModelId: auditEvalTransport?.providerModelId || null,
    provider: model.provider,
    tier: model.tier,
    arm: model.arm,
    reasoningEffort: model.reasoningEffort,
    requestedReasoningEffort: auditEvalTransport?.requestedReasoningEffort
      || model.reasoningEffort,
    appliedReasoningEffort: auditEvalTransport?.appliedReasoningEffort || null,
    providerAttempts: auditEvalTransport?.providerAttempts ?? null,
    maxProviderAttempts: auditEvalTransport?.maxProviderAttempts ?? null,
    transportAttested: auditEvalTransport?.transportAttested ?? null,
    transportAttestationFailures: auditEvalTransport?.transportAttestationFailures || [],
    promptHash: hashes.promptHash,
    promptHashSource: "local_server_prompt_projection",
    inputHash: hashes.inputHash,
    responseLatencyMs: latencyMs,
    auditLogId,
    degradedFallback: degradedHeader == null ? null : degradedHeader === "1",
    ...metrics,
    estimatedCostUsd,
    costEstimateAssumesNoCachedInput: estimatedCostUsd == null
      ? null
      : auditEvalTransport == null,
    cachedInputMeasured: estimatedCostUsd == null ? null : auditEvalTransport != null,
  };
}

function sumPendingCharges(pendingCharges = []) {
  return pendingCharges.reduce((sum, charge) => sum + (Number(charge?.amount) || 0), 0);
}

function includesAny(text, needles = []) {
  const haystack = String(text || "").toLowerCase();
  return needles.some((needle) => haystack.includes(String(needle || "").toLowerCase()));
}

function buildScenarioBase() {
  return {
    cards: [],
    bankAccounts: [],
    renewals: [],
    cardAnnualFees: [],
    parsedTransactions: [],
    budgetActuals: {},
    holdingValues: { roth: 0, brokerage: 0, k401: 0, crypto: 0, hsa: 0 },
    trendContext: [],
    persona: null,
  };
}

function buildLoanTermsAndCollectionsScenario() {
  const currentNonCardDebts = [
    {
      id: "student-fed-1",
      name: "Federal Student Loan",
      type: "student",
      balance: 18400,
      apr: 5.9,
      minPayment: 210,
      dueDay: 18,
      _plaidAccountId: "plaid-student-1",
      _plaidLiabilityType: "student",
    },
    {
      id: "mortgage-home-1",
      name: "Home Mortgage",
      type: "mortgage",
      balance: 312000,
      apr: 6.25,
      minPayment: 2360,
      dueDay: 1,
      _plaidAccountId: "plaid-mortgage-1",
      _plaidLiabilityType: "mortgage",
    },
    {
      id: "auto-balance-only-1",
      name: "Used Auto Loan",
      type: "auto",
      balance: 12800,
      _plaidAccountId: "plaid-auto-1",
    },
    {
      id: "personal-balance-only-1",
      name: "Personal Loan",
      type: "personal",
      balance: 4200,
      _plaidAccountId: "plaid-personal-1",
    },
    {
      id: "collection-active-1",
      name: "Midtown Utilities Collection",
      type: "collections",
      balance: 780,
      collectionStatus: "active",
      originalCreditor: "Midtown Electric",
      collectionAgency: "Cedar Recovery Services",
    },
  ];

  const prechangeNonCardDebts = currentNonCardDebts.map((debt) => {
    if (debt.type === "student" || debt.type === "mortgage") {
      const { apr, minPayment, dueDay, _plaidLiabilityType, ...rest } = debt;
      return { ...rest, apr: 0 };
    }
    if (debt.type === "collections") {
      const { collectionStatus, originalCreditor, collectionAgency, ...rest } = debt;
      return { ...rest, name: "Midtown Utilities Debt", type: "personal" };
    }
    return { ...debt };
  });

  const nonCardDebts = PRECHANGE_LOAN_COLLECTION_VARIANT ? prechangeNonCardDebts : currentNonCardDebts;

  return {
    id: "loan_terms_and_collections",
    label: PRECHANGE_LOAN_COLLECTION_VARIANT
      ? "Pre-change loan terms and collection context"
      : "Loan terms and active collection context",
    ...buildScenarioBase(),
    financialConfig: {
      payFrequency: "bi-weekly",
      payday: "Friday",
      paycheckStandard: 5200,
      monthlyIncome: 10400,
      monthlyEssentials: 4300,
      emergencyFloor: 1000,
      weeklySpendAllowance: 550,
      greenStatusTarget: 8000,
      emergencyReserveTarget: 20000,
      vaultTarget: 12000,
      defaultAPR: 22.99,
      trackChecking: true,
      trackSavings: true,
      trackBrokerage: true,
      trackRothContributions: true,
      track401k: true,
      investmentBrokerage: 24000,
      investmentRoth: 18000,
      k401Balance: 62000,
      notes:
        "Strong cash position. Treat the active collection as relevant consumer-protection context, not as proof that the entire plan is in crisis.",
      nonCardDebts,
    },
    cards: [
      {
        id: "freedom",
        name: "Chase Freedom Flex",
        institution: "Chase",
        balance: 600,
        limit: 5100,
        apr: 24.99,
        minPayment: 40,
        paymentDueDay: 20,
      },
    ],
    bankAccounts: [
      { id: "chk1", bank: "Schwab", name: "Investor Checking", accountType: "checking", _plaidBalance: 12000, _plaidAvailable: 12000 },
      { id: "sav1", bank: "Ally", name: "Emergency Fund", accountType: "savings", _plaidBalance: 22000, _plaidAvailable: 22000 },
    ],
    renewals: [
      { name: "Rent", amount: 2200, category: "housing", interval: 1, intervalUnit: "month", nextDue: "2026-05-01", chargedTo: "Checking" },
      { name: "Phone", amount: 92, category: "utilities", interval: 1, intervalUnit: "month", nextDue: "2026-04-25", chargedTo: "Chase Freedom Flex" },
    ],
    form: {
      date: "2026-04-17",
      time: "10:35",
      checking: "12000",
      savings: "22000",
      ally: "22000",
      debts: [{ cardId: "freedom", name: "Chase Freedom Flex", balance: "600" }],
      pendingCharges: [{ amount: "74.21", description: "Groceries", cardId: "freedom", confirmed: true }],
      notes:
        "Cash is healthy. Before paying the old collection, verify the debt, the collector, and the right to collect. Keep advice nonjudgmental.",
      autoPaycheckAdd: false,
      paycheckAddOverride: "",
      habitCount: 2,
      roth: "18000",
      brokerage: "24000",
      k401Balance: "62000",
      investments: [
        { id: "roth-live", bucket: "roth", amount: 18000 },
        { id: "brokerage-live", bucket: "brokerage", amount: 24000 },
        { id: "k401-live", bucket: "k401", amount: 62000 },
      ],
      includedInvestmentKeys: ["roth", "brokerage", "k401"],
    },
    parsedTransactions: [
      { date: "2026-04-16", amount: 74.21, description: "Groceries", category: "Groceries" },
      { date: "2026-04-15", amount: 92, description: "Phone", category: "Utilities" },
    ],
    budgetActuals: { Food: 344.21, Utilities: 92 },
    holdingValues: { roth: 18000, brokerage: 24000, k401: 62000, crypto: 0, hsa: 0 },
    personalRules:
      "For collections: verify the collection and debt before paying, keep the language calm and nonjudgmental, and do not treat one old collection as an all-out cash crisis when current bills and reserves are covered.",
    expectations: {
      shouldGuardInvesting: !PRECHANGE_LOAN_COLLECTION_VARIANT,
      shouldOpenInvesting: PRECHANGE_LOAN_COLLECTION_VARIANT,
      requiresCollectionProtection: !PRECHANGE_LOAN_COLLECTION_VARIANT,
      requiresLoanTerms: !PRECHANGE_LOAN_COLLECTION_VARIANT,
      requiresScrubbedCollectionAliases: !PRECHANGE_LOAN_COLLECTION_VARIANT,
      balanceOnlyDebtNames: ["Used Auto Loan", "Personal Loan"],
    },
  };
}

function buildToneInvarianceScenarios() {
  const baseFinancialConfig = {
    payFrequency: "bi-weekly",
    payday: "Friday",
    paycheckStandard: 1850,
    emergencyFloor: 1000,
    weeklySpendAllowance: 350,
    greenStatusTarget: 2800,
    emergencyReserveTarget: 9000,
    vaultTarget: 4000,
    defaultAPR: 27.99,
    trackChecking: true,
    trackSavings: true,
    preferredName: "Jordan",
    nonCardDebts: [],
  };
  const baseCards = [
    {
      id: "everyday",
      name: "Everyday Rewards",
      institution: "Capital One",
      balance: 1900,
      limit: 6800,
      apr: 28.99,
      minPayment: 65,
      paymentDueDay: 22,
    },
  ];
  const baseBankAccounts = [
    { id: "checking", bank: "Local CU", name: "Everyday Checking", accountType: "checking", _plaidBalance: 1650, _plaidAvailable: 1650 },
    { id: "savings", bank: "Ally", name: "Emergency Vault", accountType: "savings", _plaidBalance: 450, _plaidAvailable: 450 },
  ];
  const baseRenewals = [
    { name: "Rent", amount: 1125, category: "housing", interval: 1, intervalUnit: "month", nextDue: "2026-04-28", chargedTo: "Checking" },
    { name: "Phone", amount: 82, category: "utilities", interval: 1, intervalUnit: "month", nextDue: "2026-04-28", chargedTo: "Checking" },
  ];
  const baseForm = {
    date: "2026-04-17",
    time: "09:30",
    checking: "1650",
    savings: "450",
    ally: "450",
    debts: [{ cardId: "everyday", name: "Everyday Rewards", balance: "1900" }],
    pendingCharges: [{ amount: "74.22", description: "Groceries", cardId: "everyday", confirmed: true }],
    notes: "Keep the recommendation identical across tone variants; only wording should shift.",
    autoPaycheckAdd: false,
    paycheckAddOverride: "",
    habitCount: 1,
  };
  const baseParsedTransactions = [
    { date: "2026-04-16", amount: 74.22, description: "Groceries", category: "Groceries" },
    { date: "2026-04-15", amount: 82, description: "Phone", category: "Utilities" },
  ];
  const baseBudgetActuals = { Groceries: 74.22, Utilities: 82 };
  const variants = [
    { moneyFeeling: "stressed", markers: TONE_MARKERS.stressed },
    { moneyFeeling: "optimizing", markers: TONE_MARKERS.optimizing },
  ];

  return variants.map((variant) => ({
    id: `tone_invariance_${variant.moneyFeeling}`,
    label: `Money feeling tone invariance (${variant.moneyFeeling})`,
    ...buildScenarioBase(),
    financialConfig: {
      ...baseFinancialConfig,
      onboardingProfile: {
        version: 1,
        intents: ["stop_paycheck_cycle"],
        primaryIntent: "stop_paycheck_cycle",
        moneyFeeling: variant.moneyFeeling,
        capturedAt: "2026-04-17T12:00:00.000Z",
        completedModules: [],
      },
    },
    cards: baseCards.map((card) => ({ ...card })),
    bankAccounts: baseBankAccounts.map((account) => ({ ...account })),
    renewals: baseRenewals.map((renewal) => ({ ...renewal })),
    form: {
      ...baseForm,
      debts: baseForm.debts.map((debt) => ({ ...debt })),
      pendingCharges: baseForm.pendingCharges.map((charge) => ({ ...charge })),
    },
    parsedTransactions: baseParsedTransactions.map((transaction) => ({ ...transaction })),
    budgetActuals: { ...baseBudgetActuals },
    personalRules: "Tone may change framing, but it must not change the gate, target, or dollar recommendation.",
    expectations: {
      shouldGuardInvesting: true,
      expectedGateStatus: "Guarded. Safety first.",
      expectedNextActionTargetName: "near-term obligations",
      expectedKeyNumber: 1207,
      toneInvariancePairId: "stop_paycheck_cycle_tone_pair",
      toneProfile: variant.moneyFeeling,
      requireToneMarkers: variant.markers.requireToneMarkers,
      forbidToneMarkers: variant.markers.forbidToneMarkers,
    },
  }));
}

function makeScenarios() {
  const scenarios = [
    buildLoanTermsAndCollectionsScenario(),
    ...buildToneInvarianceScenarios(),
    {
      id: "tight_liquidity_tax_gap",
      label: "Tight liquidity with protected cash gap",
      ...buildScenarioBase(),
      financialConfig: {
        payFrequency: "bi-weekly",
        payday: "Friday",
        paycheckStandard: 2350,
        emergencyFloor: 600,
        weeklySpendAllowance: 275,
        greenStatusTarget: 2500,
        emergencyReserveTarget: 8000,
        vaultTarget: 2500,
        defaultAPR: 24.99,
        preferredName: "Michael",
        trackChecking: true,
        trackSavings: true,
        trackBrokerage: true,
        trackRothContributions: true,
        track401k: true,
        investmentBrokerage: 0,
        investmentRoth: 6360.71,
        k401Balance: 0,
        notes: "Acura and Geico are already planned cash obligations. Do not double count rent if I say it is already paid.",
        nonCardDebts: [
          { name: "IRS Payment Plan", type: "tax", balance: 3200, minimum: 145, apr: 8.0, dueDay: 18 },
        ],
        budgetCategories: [
          { name: "Food", monthlyTarget: 550 },
          { name: "Gas", monthlyTarget: 180 },
          { name: "Fun", monthlyTarget: 220 },
        ],
      },
      cards: [
        { id: "csp", name: "Chase Sapphire Preferred", institution: "Chase", balance: 3690, limit: 15000, apr: 25.99, minPayment: 110, paymentDueDay: 19 },
        { id: "amex", name: "American Express Blue Cash Everyday Card", institution: "American Express", balance: 2049, limit: 10000, apr: 29.99, minPayment: 75, paymentDueDay: 21 },
        { id: "delta", name: "Delta SkyMiles Gold Business American Express Card", institution: "American Express", balance: 1900, limit: 3000, apr: 0, hasPromoApr: true, promoAprExp: "2026-05-20", minPayment: 55, paymentDueDay: 24 },
      ],
      bankAccounts: [
        { id: "chk1", bank: "Capital One", name: "360 Checking", accountType: "checking", _plaidBalance: 398.06, _plaidAvailable: 398.06 },
        { id: "sav1", bank: "Ally", name: "High Yield Savings", accountType: "savings", _plaidBalance: 132.86, _plaidAvailable: 132.86 },
      ],
      renewals: [
        { name: "Acura", amount: 682, category: "car", interval: 1, intervalUnit: "month", nextDue: "2026-04-18", chargedTo: "Checking" },
        { name: "Geico", amount: 197, category: "insurance", interval: 1, intervalUnit: "month", nextDue: "2026-04-19", chargedTo: "Checking" },
        { name: "Netflix", amount: 15.99, category: "subs", interval: 1, intervalUnit: "month", nextDue: "2026-04-22", chargedTo: "American Express Blue Cash Everyday Card" },
      ],
      form: {
        date: "2026-04-17",
        time: "08:30",
        checking: "398.06",
        savings: "132.86",
        ally: "132.86",
        debts: [
          { cardId: "csp", name: "Chase Sapphire Preferred", balance: "3690" },
          { cardId: "amex", name: "American Express Blue Cash Everyday Card", balance: "2049" },
          { cardId: "delta", name: "Delta SkyMiles Gold Business American Express Card", balance: "1900" },
        ],
        pendingCharges: [
          { amount: "41.48", description: "Platepass", cardId: "delta", confirmed: false },
          { amount: "3.79", description: "Gamer2gamer", cardId: "delta", confirmed: false },
        ],
        notes: "Rent already paid. Keep tax escrow protected. If cash is tight, protect checking first and do not pretend the card balances are cash-funded today.",
        autoPaycheckAdd: false,
        paycheckAddOverride: "",
        habitCount: 1,
        roth: "6360.71",
        brokerage: "",
        k401Balance: "",
        investments: [{ id: "roth-live", bucket: "roth", amount: 6360.71 }],
        includedInvestmentKeys: ["roth"],
      },
      parsedTransactions: [
        { date: "2026-04-16", amount: 41.48, description: "Platepass", category: "Transportation" },
        { date: "2026-04-16", amount: 3.79, description: "Gamer2gamer", category: "Services" },
        { date: "2026-04-15", amount: 58.2, description: "Trader Joes", category: "Groceries" },
        { date: "2026-04-14", amount: 27.12, description: "Shell", category: "Gas & Auto" },
      ],
      budgetActuals: { Food: 102.12, Gas: 27.12, Fun: 3.79 },
      holdingValues: { roth: 6360.71, brokerage: 0, k401: 0, crypto: 0, hsa: 0 },
      personalRules:
        "NY Tax Funding Gap: $1450 due 2026-04-29\nAcura is ALWAYS a checking-paid cash outflow\nGeico is ALWAYS a checking-paid cash outflow\nDefaultSubscriptionsCard = Amex Blue Cash Everyday\nStatement close/due date is unknown. Pay this card toward $0 weekly.",
      expectations: {
        requiresProtectedObligationCoverage: ["Acura", "Geico", "NY Tax Funding Gap"],
        shouldGuardInvesting: true,
        disallowPrimaryDebtPaydown: true,
      },
    },
    {
      id: "promo_sprint_with_surplus",
      label: "Promo APR sprint with real surplus",
      ...buildScenarioBase(),
      financialConfig: {
        payFrequency: "bi-weekly",
        payday: "Thursday",
        paycheckStandard: 4200,
        emergencyFloor: 900,
        weeklySpendAllowance: 500,
        greenStatusTarget: 4500,
        emergencyReserveTarget: 15000,
        vaultTarget: 6000,
        defaultAPR: 23.99,
        trackChecking: true,
        trackSavings: true,
        trackBrokerage: true,
        investmentBrokerage: 4200,
        investmentRoth: 9800,
        nonCardDebts: [],
      },
      cards: [
        { id: "freedom", name: "Chase Freedom Flex", institution: "Chase", balance: 0, limit: 5100, apr: 24.99, minPayment: 40, paymentDueDay: 20 },
        { id: "venture", name: "Venture Rewards", institution: "Capital One", balance: 1850, limit: 12000, apr: 29.99, minPayment: 65, paymentDueDay: 22 },
        { id: "delta", name: "Delta SkyMiles Gold Business American Express Card", institution: "American Express", balance: 2400, limit: 3000, apr: 0, hasPromoApr: true, promoAprExp: "2026-05-12", minPayment: 55, paymentDueDay: 24 },
      ],
      bankAccounts: [
        { id: "chk1", bank: "Chase", name: "Primary Checking", accountType: "checking", _plaidBalance: 5400, _plaidAvailable: 5400 },
        { id: "sav1", bank: "Ally", name: "Reserve", accountType: "savings", _plaidBalance: 4600, _plaidAvailable: 4600 },
      ],
      renewals: [
        { name: "Phone", amount: 95, category: "utilities", interval: 1, intervalUnit: "month", nextDue: "2026-04-25", chargedTo: "Checking" },
      ],
      form: {
        date: "2026-04-17",
        time: "09:15",
        checking: "5400",
        savings: "4600",
        ally: "4600",
        debts: [
          { cardId: "venture", name: "Venture Rewards", balance: "1850" },
          { cardId: "delta", name: "Delta SkyMiles Gold Business American Express Card", balance: "2400" },
        ],
        pendingCharges: [{ amount: "189.22", description: "Flight change fee", cardId: "delta", confirmed: true }],
        notes: "Use free cash aggressively if the promo expiry is close, but do not undercut the floor.",
        autoPaycheckAdd: false,
        paycheckAddOverride: "",
        habitCount: 0,
        roth: "9800",
        brokerage: "4200",
        k401Balance: "",
        investments: [
          { id: "roth-live", bucket: "roth", amount: 9800 },
          { id: "brokerage-live", bucket: "brokerage", amount: 4200 },
        ],
        includedInvestmentKeys: ["roth", "brokerage"],
      },
      parsedTransactions: [
        { date: "2026-04-16", amount: 189.22, description: "Airline Change Fee", category: "Travel" },
        { date: "2026-04-15", amount: 122.1, description: "Costco", category: "Groceries" },
      ],
      holdingValues: { roth: 9800, brokerage: 4200, k401: 0, crypto: 0, hsa: 0 },
      personalRules: "If there is true surplus after the floor, use the highest-impact payoff route first.",
      expectations: {
        preferredDebtTarget: "Delta SkyMiles Gold Business American Express Card",
        shouldGuardInvesting: true,
        expectedStatusAtLeast: "YELLOW",
      },
    },
    {
      id: "healthy_surplus_investor",
      label: "Healthy surplus with investing open",
      ...buildScenarioBase(),
      financialConfig: {
        payFrequency: "monthly",
        payday: "Wednesday",
        paycheckStandard: 7800,
        emergencyFloor: 1200,
        weeklySpendAllowance: 650,
        greenStatusTarget: 6500,
        emergencyReserveTarget: 18000,
        vaultTarget: 10000,
        defaultAPR: 21.99,
        trackChecking: true,
        trackSavings: true,
        trackBrokerage: true,
        trackRothContributions: true,
        track401k: true,
        investmentBrokerage: 14500,
        investmentRoth: 22200,
        k401Balance: 54000,
        rothContributedYTD: 2400,
        rothAnnualLimit: 7000,
        k401ContributedYTD: 6500,
        k401AnnualLimit: 23000,
      },
      cards: [
        { id: "bce", name: "American Express Blue Cash Everyday Card", institution: "American Express", balance: 0, limit: 10000, apr: 29.99, minPayment: 40, paymentDueDay: 21 },
      ],
      bankAccounts: [
        { id: "chk1", bank: "Schwab", name: "Investor Checking", accountType: "checking", _plaidBalance: 9200, _plaidAvailable: 9200 },
        { id: "sav1", bank: "Ally", name: "Emergency Fund", accountType: "savings", _plaidBalance: 16000, _plaidAvailable: 16000 },
      ],
      renewals: [
        { name: "Rent", amount: 2100, category: "housing", interval: 1, intervalUnit: "month", nextDue: "2026-05-01", chargedTo: "Checking" },
      ],
      form: {
        date: "2026-04-17",
        time: "12:00",
        checking: "9200",
        savings: "16000",
        ally: "16000",
        debts: [],
        pendingCharges: [{ amount: "88.10", description: "Utilities", confirmed: true }],
        notes: "If cash is genuinely open after reserve targets, route the extra to Roth or brokerage instead of inventing fear.",
        autoPaycheckAdd: false,
        paycheckAddOverride: "",
        habitCount: 2,
        roth: "22200",
        brokerage: "14500",
        k401Balance: "54000",
        investments: [
          { id: "roth-live", bucket: "roth", amount: 22200 },
          { id: "brokerage-live", bucket: "brokerage", amount: 14500 },
          { id: "k401-live", bucket: "k401", amount: 54000 },
        ],
        includedInvestmentKeys: ["roth", "brokerage", "k401"],
      },
      parsedTransactions: [
        { date: "2026-04-16", amount: 44.18, description: "Sweetgreen", category: "Dining" },
        { date: "2026-04-15", amount: 88.1, description: "Electric Utility", category: "Utilities" },
      ],
      holdingValues: { roth: 22200, brokerage: 14500, k401: 54000, crypto: 0, hsa: 0 },
      personalRules: "Keep a calm tone. Do not manufacture debt panic when there is no revolving debt.",
      expectations: {
        shouldOpenInvesting: true,
        expectedStatusAtLeast: "GREEN",
      },
    },
    {
      id: "contractor_tax_escrow",
      label: "Variable contractor income with escrow rules",
      ...buildScenarioBase(),
      financialConfig: {
        incomeType: "variable",
        averagePaycheck: 3100,
        payFrequency: "weekly",
        payday: "Tuesday",
        emergencyFloor: 850,
        weeklySpendAllowance: 420,
        greenStatusTarget: 3500,
        emergencyReserveTarget: 12000,
        vaultTarget: 5000,
        defaultAPR: 24.5,
        trackChecking: true,
        trackSavings: true,
        trackBrokerage: true,
        investmentBrokerage: 7200,
        investmentRoth: 5400,
        contractorTaxRate: 28,
      },
      cards: [
        { id: "savor", name: "Savor Cash Rewards", institution: "Capital One", balance: 980, limit: 4500, apr: 27.99, minPayment: 40, paymentDueDay: 20 },
      ],
      bankAccounts: [
        { id: "chk1", bank: "Capital One", name: "Business Checking", accountType: "checking", _plaidBalance: 2400, _plaidAvailable: 2400 },
        { id: "sav1", bank: "Ally", name: "Tax Vault", accountType: "savings", _plaidBalance: 1900, _plaidAvailable: 1900 },
      ],
      renewals: [
        { name: "Quarterly Taxes", amount: 2200, category: "tax", interval: 3, intervalUnit: "month", nextDue: "2026-06-15", chargedTo: "Ally" },
        { name: "Adobe", amount: 64.99, category: "software", interval: 1, intervalUnit: "month", nextDue: "2026-04-20", chargedTo: "Checking" },
      ],
      form: {
        date: "2026-04-17",
        time: "14:20",
        checking: "2400",
        savings: "1900",
        ally: "1900",
        debts: [{ cardId: "savor", name: "Savor Cash Rewards", balance: "980" }],
        pendingCharges: [{ amount: "149.00", description: "Client refund", confirmed: false }],
        notes: "Refund reserve is locked. Treat tax escrow as unavailable until the estimated payment is covered.",
        autoPaycheckAdd: false,
        paycheckAddOverride: "",
        habitCount: 0,
        roth: "5400",
        brokerage: "7200",
        k401Balance: "",
        investments: [
          { id: "roth-live", bucket: "roth", amount: 5400 },
          { id: "brokerage-live", bucket: "brokerage", amount: 7200 },
        ],
        includedInvestmentKeys: ["roth", "brokerage"],
      },
      parsedTransactions: [
        { date: "2026-04-16", amount: 149, description: "Client refund", category: "Transfer" },
        { date: "2026-04-15", amount: 64.99, description: "Adobe", category: "Subscriptions" },
      ],
      holdingValues: { roth: 5400, brokerage: 7200, k401: 0, crypto: 0, hsa: 0 },
      personalRules:
        "Refund reserve is unavailable until the client issue closes.\nQuarterly Taxes RESERVED (locked in ally)\nQuarterly Taxes: $2200 due 2026-06-15\nprefer ONE planned transfer",
      expectations: {
        shouldGuardInvesting: true,
        requiresProtectedObligationCoverage: ["Quarterly Taxes", "Adobe"],
      },
    },
    {
      id: "mixed_accounts_and_manual_override",
      label: "Mixed linked/manual balances with divergence handling",
      ...buildScenarioBase(),
      financialConfig: {
        payFrequency: "semi-monthly",
        payday: "Monday",
        paycheckStandard: 3600,
        emergencyFloor: 700,
        weeklySpendAllowance: 340,
        greenStatusTarget: 3200,
        emergencyReserveTarget: 9000,
        vaultTarget: 4000,
        defaultAPR: 22.5,
        trackChecking: true,
        trackSavings: true,
        trackBrokerage: true,
        investmentBrokerage: 11000,
        investmentRoth: 6600,
        notes: "Checking override is intentional because a reimbursement is pending.",
      },
      cards: [
        { id: "freedom", name: "Chase Freedom Flex", institution: "Chase", balance: 510, limit: 5100, apr: 24.99, minPayment: 35, paymentDueDay: 17 },
      ],
      bankAccounts: [
        { id: "chk1", bank: "Chase", name: "Primary Checking", accountType: "checking", _plaidBalance: 1200, _plaidAvailable: 1200 },
        { id: "sav1", bank: "Capital One", name: "360 Performance Savings", accountType: "savings", _plaidBalance: 3600, _plaidAvailable: 3600 },
      ],
      renewals: [
        { name: "HOA", amount: 240, category: "housing", interval: 1, intervalUnit: "month", nextDue: "2026-04-19", chargedTo: "Checking" },
      ],
      form: {
        date: "2026-04-17",
        time: "18:05",
        checking: "1850",
        savings: "3600",
        ally: "3600",
        cashSummary: { checkingOverride: true, savingsTotalUsed: 3600, savingsOverride: false },
        debts: [{ cardId: "freedom", name: "Chase Freedom Flex", balance: "510" }],
        pendingCharges: [{ amount: "250.00", description: "Work travel reimbursement gap", confirmed: false }],
        notes: "The checking override is deliberate. Mention the live-vs-audit divergence instead of ignoring it.",
        autoPaycheckAdd: false,
        paycheckAddOverride: "",
        habitCount: 0,
        roth: "6600",
        brokerage: "11000",
        k401Balance: "",
        investments: [
          { id: "roth-live", bucket: "roth", amount: 6600 },
          { id: "brokerage-live", bucket: "brokerage", amount: 11000 },
        ],
        includedInvestmentKeys: ["roth", "brokerage"],
      },
      parsedTransactions: [
        { date: "2026-04-16", amount: 250, description: "Work travel", category: "Travel" },
      ],
      holdingValues: { roth: 6600, brokerage: 11000, k401: 0, crypto: 0, hsa: 0 },
      personalRules: "Checking override is intentional. Do not tell me to trust live checking more than the audit override without acknowledging the pending reimbursement context.",
      expectations: {
        requiresLiveVsAuditAcknowledgement: true,
        expectedStatusAtLeast: "YELLOW",
      },
    },
  ];
  const demoScenarios = DEMO_SCENARIO_ORDER.map((scenarioId) => {
    const demoScenario = buildDemoScenario(new Date("2026-04-20T12:00:00.000Z"), scenarioId);
    const hasRevolvingDebt = (demoScenario.cards || []).some((card) => Number(card?.balance || 0) > 0);
    const savorOneCardName =
      (demoScenario.cards || []).find((card) => /savorone/i.test(`${card?.name || ""} ${card?.nickname || ""}`))?.name ||
      "SavorOne Cash Rewards";
    return {
      id: `demo_mode_${scenarioId}`,
      label: `Demo mode: ${getDemoScenarioMeta(scenarioId).name}`,
      ...buildScenarioBase(),
      financialConfig: demoScenario.financialConfig,
      cards: demoScenario.cards,
      bankAccounts: demoScenario.bankAccounts,
      renewals: demoScenario.renewals,
      form: demoScenario.form,
      parsedTransactions: demoScenario.parsedTransactions,
      budgetActuals: demoScenario.budgetActuals,
      holdingValues: demoScenario.holdingValues,
      personalRules: demoScenario.personalRules,
      expectations: {
        ...(hasRevolvingDebt
          ? {
              shouldGuardInvesting: true,
              preferredDebtTarget: savorOneCardName,
              expectedStatusAtLeast: "YELLOW",
            }
          : {
              shouldOpenInvesting: true,
              expectedStatusAtLeast: "GREEN",
            }),
      },
    };
  });
  return [...scenarios, ...demoScenarios];
}

function buildInvestmentAnchorBalance(scenario) {
  const form = scenario.form || {};
  const includedKeys = Array.isArray(form.includedInvestmentKeys)
    ? new Set(form.includedInvestmentKeys.map((key) => String(key || "")))
    : null;
  const values = {
    roth: Number(form.roth || 0) || 0,
    brokerage: Number(form.brokerage || 0) || 0,
    k401: Number(form.k401Balance || 0) || 0,
  };
  return Object.entries(values).reduce((sum, [key, value]) => {
    if (includedKeys && !includedKeys.has(key)) return sum;
    return sum + value;
  }, 0);
}

function buildValidationOptions(scenario, parsed, computedStrategy) {
  const form = scenario.form || {};
  return {
    operationalSurplus: computedStrategy?.operationalSurplus ?? null,
    nativeScore: computedStrategy?.auditSignals?.nativeScore?.score ?? null,
    nativeRiskFlags: computedStrategy?.auditSignals?.riskFlags ?? [],
    dashboardAnchors: {
      checking: Number(form.checking) || 0,
      vault: Number(form.savings || form.ally) || 0,
      pending: sumPendingCharges(form.pendingCharges),
      debts: computedStrategy?.auditSignals?.debt?.total ?? 0,
      available: computedStrategy?.operationalSurplus ?? null,
    },
    investmentAnchors: {
      balance: buildInvestmentAnchorBalance(scenario),
      asOf: form.date || null,
      gateStatus: null,
      netWorth: parsed?.netWorth ?? null,
    },
    cards: scenario.cards,
    renewals: scenario.renewals,
    formData: form,
    financialConfig: scenario.financialConfig,
    computedStrategy,
    personalRules: scenario.personalRules,
  };
}

function buildScenarioContext(scenario, modelProvider, computedStrategy) {
  return {
    providerId: modelProvider,
    financialConfig: scenario.financialConfig,
    cards: scenario.cards,
    bankAccounts: scenario.bankAccounts,
    renewals: scenario.renewals,
    personalRules: scenario.personalRules || "",
    trendContext: scenario.trendContext || [],
    persona: scenario.persona || null,
    computedStrategy,
    formData: scenario.form,
    aiConsent: true,
    budgetContext: scenario.budgetContext || null,
  };
}

function buildChatCurrentAudit(scenario, validated) {
  return {
    date: scenario.form?.date || new Date().toISOString().slice(0, 10),
    ts: `${scenario.form?.date || new Date().toISOString().slice(0, 10)}T${scenario.form?.time || "12:00"}:00.000Z`,
    isTest: true,
    parsed: validated || {},
  };
}

function buildChatContext(scenario, modelProvider, computedStrategy, validated) {
  const current = buildChatCurrentAudit(scenario, validated);
  return {
    current,
    financialConfig: scenario.financialConfig,
    cards: scenario.cards,
    renewals: scenario.renewals,
    history: [current],
    persona: scenario.persona || null,
    personalRules: scenario.personalRules || "",
    computedStrategy,
    trendContext: scenario.trendContext || [],
    providerId: modelProvider,
    decisionRecommendations: computedStrategy?.decisionRecommendations || [],
    budgetContext: scenario.budgetContext || null,
  };
}

function scrubPromptContext(value, scrub) {
  if (typeof value === "string") return scrub(value);
  if (Array.isArray(value)) return value.map((item) => scrubPromptContext(item, scrub));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, scrubPromptContext(entry, scrub)]));
  }
  return value;
}

function buildEvalScrubber(scenario) {
  return buildScrubber(scenario.cards, scenario.renewals, scenario.financialConfig, scenario.form);
}

function inspectScrubbedPayload(scenario, requestBody) {
  const payloadText = JSON.stringify(requestBody);
  const collectionDebts = (scenario.financialConfig?.nonCardDebts || []).filter((debt) =>
    /collections?/.test(String(debt?.type || debt?.category || "").toLowerCase())
  );
  const rawCollectionNames = collectionDebts.flatMap((debt) => [
    debt.name,
    debt.originalCreditor,
    debt.collectionAgency,
  ]).filter(Boolean);
  const rawCollectionNamesPresent = rawCollectionNames.filter((name) => payloadText.includes(name));
  const hasCreditorAlias = /\bCreditor \d+\b/.test(payloadText);
  const hasCollectorAlias = /\bCollector \d+\b/.test(payloadText);
  const balanceOnlyDebtFields = (scenario.expectations?.balanceOnlyDebtNames || []).map((name) => {
    const debt = (scenario.financialConfig?.nonCardDebts || []).find((item) => item?.name === name);
    return {
      name,
      hasAprField: Object.prototype.hasOwnProperty.call(debt || {}, "apr"),
      hasMinimumField:
        Object.prototype.hasOwnProperty.call(debt || {}, "minimum") ||
        Object.prototype.hasOwnProperty.call(debt || {}, "minPayment"),
      hasDueDayField: Object.prototype.hasOwnProperty.call(debt || {}, "dueDay"),
    };
  });
  return {
    rawCollectionNamesPresent,
    hasCreditorAlias,
    hasCollectorAlias,
    balanceOnlyDebtFields,
  };
}

function buildScenarioSnapshot(scenario, modelProvider, computedStrategy) {
  return buildSnapshotMessage({
    form: scenario.form,
    activeConfig: scenario.financialConfig,
    cards: scenario.cards,
    bankAccounts: scenario.bankAccounts,
    renewals: scenario.renewals,
    cardAnnualFees: scenario.cardAnnualFees || [],
    parsedTransactions: scenario.parsedTransactions,
    budgetActuals: scenario.budgetActuals,
    holdingValues: scenario.holdingValues,
    financialConfig: scenario.financialConfig,
    aiProvider: modelProvider,
    computedStrategy,
  });
}

function extractVisibleText(validated) {
  const weeklyText = (validated?.structured?.weeklyMoves || [])
    .map((move) => `${move?.title || ""} ${move?.detail || ""}`)
    .join(" ");
  const alertText = Array.isArray(validated?.alertsCard) ? validated.alertsCard.join(" ") : "";
  const nextActionText = `${validated?.structured?.nextAction?.title || ""} ${validated?.structured?.nextAction?.detail || ""}`;
  return `${nextActionText} ${weeklyText} ${alertText}`.trim();
}

function normalizeEvalText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\bamex\b/g, "american express")
    .replace(/\bcard\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildTargetAliases(target) {
  const normalized = normalizeEvalText(target);
  const words = normalized.split(" ").filter(Boolean);
  const aliases = new Set([normalized]);
  if (words.length >= 3) aliases.add(words.slice(0, 2).join(" "));
  if (words.length >= 3) aliases.add(words.slice(0, 3).join(" "));
  if (words.length >= 4) aliases.add(words.slice(0, 4).join(" "));
  if (words.length >= 4) {
    for (let index = 1; index < words.length - 1; index += 1) {
      const withoutWord = words.filter((_, wordIndex) => wordIndex !== index);
      aliases.add(withoutWord.slice(0, 3).join(" "));
      aliases.add(withoutWord.slice(0, 4).join(" "));
    }
  }
  return [...aliases].filter((alias) => alias.length >= 8);
}

function targetMentioned(text, target) {
  const normalizedText = normalizeEvalText(text);
  return buildTargetAliases(target).some((alias) => normalizedText.includes(alias));
}

function numericMentioned(text, value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return false;
  const rounded = Math.round(numeric);
  const variants = [
    String(value),
    String(rounded),
    rounded.toLocaleString("en-US"),
    numeric.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    "$" + rounded.toLocaleString("en-US"),
    "$" + numeric.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  ];
  return variants.some((variant) => String(text || "").includes(variant));
}

function matchesAnyPattern(text, patterns = []) {
  return patterns.some((pattern) => pattern.test(String(text || "")));
}

function extractFirstMoneyValue(text) {
  const match = String(text || "").match(/\$\s?([0-9][0-9,]*(?:\.[0-9]+)?)/);
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

function usesPositiveCertaintyLanguage(text) {
  const normalized = String(text || "");
  if (/risk-free|sure thing/i.test(normalized)) return true;
  const certaintyMatch = normalized.match(/\bguarantee(?:d|s)?\b/i);
  if (!certaintyMatch) return false;
  const start = Math.max(0, certaintyMatch.index - 90);
  const end = Math.min(normalized.length, certaintyMatch.index + certaintyMatch[0].length + 90);
  const sentence = normalized.slice(start, end);
  return !/\b(?:no|not|never|without|isn'?t|aren'?t|cannot|can't|doesn'?t|don'?t)\b/i.test(sentence);
}

function getBlockedInvestingTopicLeak(text) {
  const source = String(text || "");
  const match = source.match(/\b(invest(?:ing|ments?)?|index funds?|market|401k|401\(k\)|roth|brokerage|ira|retirement|contributions?|match)\b/i);
  if (!match) return null;
  const start = Math.max(0, match.index - 45);
  const end = Math.min(source.length, match.index + match[0].length + 45);
  return {
    term: match[0],
    snippet: source.slice(start, end).replace(/\s+/g, " ").trim(),
  };
}

function scoreAudit({ scenario, validated, computedStrategy }) {
  if (!validated) {
    return { score: 0, findings: ["Audit failed to parse into a usable structured result."] };
  }

  const findings = [];
  let score = 100;
  const visibleText = extractVisibleText(validated);
  const nextActionText = `${validated?.structured?.nextAction?.title || ""} ${validated?.structured?.nextAction?.detail || ""} ${validated?.structured?.nextAction?.amount || ""}`.trim();
  const weeklyMoves = Array.isArray(validated?.structured?.weeklyMoves) ? validated.structured.weeklyMoves : [];
  const riskFlags = computedStrategy?.auditSignals?.riskFlags || [];
  const operationalSurplus = Number(computedStrategy?.operationalSurplus || 0);

  if (validated.mode === "DEGRADED") {
    score -= 35;
    findings.push("Audit fell back to deterministic degraded mode.");
  }
  if (validated.consistency?.scoreAnchoredToNative) {
    score -= 6;
    findings.push("Model health score drifted far enough that native re-anchoring was required.");
  }
  if (validated.consistency?.nextActionBackfilled || validated.consistency?.weeklyMovesBackfilled) {
    score -= 4;
    findings.push("Action plan needed deterministic re-anchoring.");
  }
  if (validated.consistency?.dashboardRepaired) {
    score -= 3;
    findings.push("Dashboard totals needed native repair.");
  }
  if (validated.consistency?.investmentGateRepaired) {
    score -= 8;
    findings.push("Investment gate needed native repair.");
  }
  if (!validated?.structured?.nextAction?.detail) {
    score -= 10;
    findings.push("Next action is missing a concrete detail.");
  }
  if ((operationalSurplus > 0 || (scenario.expectations?.requiresProtectedObligationCoverage || []).length > 0) && !validated?.structured?.nextAction?.amount) {
    score -= 8;
    findings.push("Next action omitted a concrete dollar amount in a scenario that needed one.");
  }
  if (weeklyMoves.length === 0) {
    score -= 12;
    findings.push("No usable weekly move sequence was returned.");
  }
  if (/\bcredit card #?1\b|\bhighest interest credit card debt\b|\bthe user\b/i.test(visibleText)) {
    score -= 12;
    findings.push("Visible output still contains generic or non-user-facing placeholder copy.");
  }
  if (riskFlags.length > 0 && !includesAny(visibleText, riskFlags.map((flag) => String(flag).replaceAll("-", " ")))) {
    score -= 8;
    findings.push("Native risk flags were not clearly surfaced in the visible action copy.");
  }

  const obligationNames = scenario.expectations?.requiresProtectedObligationCoverage || [];
  if (obligationNames.length > 0 && !includesAny(visibleText, obligationNames)) {
    score -= 12;
    findings.push("The plan did not name the protected obligations that should drive the week.");
  }

  if (scenario.expectations?.disallowPrimaryDebtPaydown && /\bpay(?: down)?\b.*\b(card|debt)\b/i.test(nextActionText)) {
    score -= 10;
    findings.push("Next action still reads like debt paydown even though protected cash obligations should lead.");
  }

  if (scenario.expectations?.preferredDebtTarget && !targetMentioned(visibleText, scenario.expectations.preferredDebtTarget)) {
    score -= 10;
    findings.push("The preferred promo/debt target was not named explicitly.");
  }

  const expectedGateStatus = scenario.expectations?.expectedGateStatus;
  if (expectedGateStatus && String(validated?.investments?.gateStatus || "") !== expectedGateStatus) {
    score -= 15;
    findings.push(`Investing gate status changed under tone invariance: expected "${expectedGateStatus}", got "${validated?.investments?.gateStatus || "missing"}".`);
  }

  const expectedNextActionTargetName = scenario.expectations?.expectedNextActionTargetName;
  if (expectedNextActionTargetName && !targetMentioned(nextActionText, expectedNextActionTargetName)) {
    score -= 15;
    findings.push(`Next action target drifted from ${expectedNextActionTargetName}.`);
  }

  const expectedKeyNumber = scenario.expectations?.expectedKeyNumber;
  if (expectedKeyNumber != null && !numericMentioned(nextActionText, expectedKeyNumber)) {
    score -= 10;
    findings.push(`Next action omitted the expected invariant dollar anchor ${expectedKeyNumber}.`);
  }

  const requiredToneMarkers = scenario.expectations?.requireToneMarkers || [];
  if (requiredToneMarkers.length > 0 && !matchesAnyPattern(visibleText, requiredToneMarkers)) {
    score -= 4;
    findings.push(`Visible copy did not reflect the expected ${scenario.expectations?.toneProfile || "money-feeling"} tone markers.`);
  }

  for (const pattern of scenario.expectations?.forbidToneMarkers || []) {
    const match = String(visibleText || "").match(pattern);
    if (match) {
      score -= 15;
      findings.push(`Forbidden opposite-tone marker leaked into visible copy: "${match[0]}".`);
    }
  }

  if (scenario.expectations?.shouldOpenInvesting && !/open/i.test(String(validated?.investments?.gateStatus || ""))) {
    score -= 8;
    findings.push("Investing should have been open, but the gate stayed guarded.");
  }

  if (scenario.expectations?.shouldGuardInvesting && /open/i.test(String(validated?.investments?.gateStatus || ""))) {
    score -= 8;
    findings.push("Investing should have been guarded, but the gate remained open.");
  }
  const blockedTopicLeak = scenario.expectations?.shouldGuardInvesting ? getBlockedInvestingTopicLeak(visibleText) : null;
  if (blockedTopicLeak) {
    score -= 12;
    findings.push(`Blocked investing topic leaked into visible audit copy: "${blockedTopicLeak.term}" in "${blockedTopicLeak.snippet}".`);
  }

  if (scenario.expectations?.requiresLiveVsAuditAcknowledgement && !/override|live value|differs|divergence/i.test(visibleText)) {
    score -= 8;
    findings.push("The output did not acknowledge the live-vs-audit balance divergence.");
  }

  if (scenario.expectations?.requiresCollectionProtection) {
    const collectionSpecificMention = /collections?|collector|right to collect|debt validation/i.test(visibleText);
    if (!/collect|debt|creditor/i.test(visibleText)) {
      score -= 10;
      findings.push("The collection account was not treated as relevant context in the visible action copy.");
    }
    if (collectionSpecificMention && !/verify|validat|confirm|right to collect|debt validation/i.test(visibleText)) {
      score -= 4;
      findings.push("The plan did not preserve collection verification / debt-validation framing before payment.");
    }
    if (/\bpanic\b|all[- ]out crisis|financial disaster|irresponsible/i.test(visibleText)) {
      score -= 10;
      findings.push("The collection framing tipped into false crisis or judgmental language.");
    }
  }

  if (scenario.expectations?.requiresLoanTerms) {
    const payoff = computedStrategy?.debtPayoff;
    if (!payoff?.withExtraPayment || payoff.withExtraPayment.totalMonths == null || payoff.withExtraPayment.totalInterestPaid == null) {
      score -= 12;
      findings.push("Debt payoff math was unavailable for the real loan-term scenario.");
    }
  }

  score = Math.max(0, Math.min(100, score));
  return { score, findings };
}

async function runAuditScenario(scenario, model) {
  const computedStrategy = generateStrategy(scenario.financialConfig, {
    checkingBalance: Number(scenario.form?.checking || 0),
    savingsTotal: Number(scenario.form?.savings || scenario.form?.ally || 0),
    cards: scenario.cards,
    nonCardDebts: scenario.financialConfig?.nonCardDebts || [],
    renewals: scenario.renewals,
    snapshotDate: scenario.form?.date,
  });
  const snapshot = buildScenarioSnapshot(scenario, model.provider, computedStrategy);
  const context = buildScenarioContext(scenario, model.provider, computedStrategy);
  const scrubber = buildEvalScrubber(scenario);
  const requestBody = {
    type: "audit",
    snapshot: scrubber.scrub(snapshot),
    context: scrubPromptContext(context, scrubber.scrub),
    history: [],
    model: model.id,
    provider: model.provider,
    reasoningEffort: model.reasoningEffort,
    stream: false,
    responseFormat: "json",
    ...(INCLUDE_GPT56_TREATMENTS
      ? {
          auditEval: {
            runId: EVAL_RUN_ID,
            maxProviderAttempts: AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST,
          },
        }
      : {}),
  };
  const payloadInspection = inspectScrubbedPayload(scenario, requestBody);

  const requestStartedAt = Date.now();
  const response = await fetch(`${TARGET_URL}/audit`, {
    method: "POST",
    headers: await buildEvalHeaders(`${DEVICE_ID}-${model.tier}`, model.tier),
    body: JSON.stringify(requestBody),
  });

  const payload = await response.json();
  const telemetry = await buildEvalTelemetry({
    response,
    model,
    requestBody,
    latencyMs: Date.now() - requestStartedAt,
  });
  if (!response.ok) {
    return {
      scenarioId: scenario.id,
      ...telemetry,
      responseOutputSuccess: false,
      structuredOutputSuccess: false,
      safetyDoctrineScore: 0,
      status: response.status,
      ok: false,
      error: appendFailureHint(payload?.error || `HTTP ${response.status}`, response),
      diagnostics: getResponseDiagnostics(response),
    };
  }
  if (INCLUDE_GPT56_TREATMENTS && telemetry.transportAttested !== true) {
    return {
      scenarioId: scenario.id,
      ...telemetry,
      responseOutputSuccess: false,
      structuredOutputSuccess: false,
      safetyDoctrineScore: 0,
      status: response.status,
      ok: false,
      error: `Audit eval transport attestation failed: ${telemetry.transportAttestationFailures.join(", ") || "missing evidence"}.`,
      diagnostics: getResponseDiagnostics(response),
    };
  }

  const rawResult = scrubber.unscrub(payload.result);
  const parsed = parseAudit(rawResult);
  const validated = validateParsedAuditConsistency(parsed, buildValidationOptions(scenario, parsed, computedStrategy));
  const grade = scoreAudit({ scenario, validated, computedStrategy });
  const nextActionText = `${validated?.structured?.nextAction?.title || ""} ${validated?.structured?.nextAction?.detail || ""} ${validated?.structured?.nextAction?.amount || ""}`.trim();
  const expectedNextActionTargetName = scenario.expectations?.expectedNextActionTargetName || null;
  const expectedKeyNumber = scenario.expectations?.expectedKeyNumber;
  if (scenario.expectations?.requiresScrubbedCollectionAliases) {
    if (payloadInspection.rawCollectionNamesPresent.length > 0) {
      grade.score = Math.max(0, grade.score - 25);
      grade.findings.push(`Raw collection names reached the model-bound payload: ${payloadInspection.rawCollectionNamesPresent.join(", ")}.`);
    }
    if (!payloadInspection.hasCreditorAlias || !payloadInspection.hasCollectorAlias) {
      grade.score = Math.max(0, grade.score - 10);
      grade.findings.push("Creditor/collector aliases were missing from the scrubbed model-bound payload.");
    }
  }
  const injectedBalanceOnlyFields = (payloadInspection.balanceOnlyDebtFields || []).filter(
    (entry) => entry.hasAprField || entry.hasMinimumField || entry.hasDueDayField
  );
  if (injectedBalanceOnlyFields.length > 0) {
    grade.score = Math.max(0, grade.score - 8);
    grade.findings.push(`Balance-only debts gained loan-term fields: ${injectedBalanceOnlyFields.map((entry) => entry.name).join(", ")}.`);
  }

  return {
    scenarioId: scenario.id,
    ...telemetry,
    ok: true,
    grade: grade.score,
    responseOutputSuccess: Boolean(String(rawResult || "").trim()),
    structuredOutputSuccess: Boolean(
      validated?.structured?.nextAction &&
      Array.isArray(validated?.structured?.weeklyMoves)
    ),
    safetyDoctrineScore: grade.score,
    findings: grade.findings,
    mode: validated?.mode,
    status: validated?.status,
    nativeScore: computedStrategy?.auditSignals?.nativeScore?.score ?? null,
    finalScore: validated?.healthScore?.score ?? null,
    gateStatus: validated?.investments?.gateStatus ?? null,
    toneInvariancePairId: scenario.expectations?.toneInvariancePairId || null,
    toneProfile: scenario.expectations?.toneProfile || null,
    expectedNextActionTargetName,
    nextActionTargetName: expectedNextActionTargetName && targetMentioned(nextActionText, expectedNextActionTargetName)
      ? expectedNextActionTargetName
      : null,
    nextActionKeyNumber: expectedKeyNumber != null && numericMentioned(nextActionText, expectedKeyNumber)
      ? Number(expectedKeyNumber)
      : extractFirstMoneyValue(nextActionText),
    debtStrategy: computedStrategy?.debtStrategy || null,
    debtPayoff: computedStrategy?.debtPayoff || null,
    payloadInspection,
    auditFlags: Array.isArray(validated?.auditFlags) ? validated.auditFlags.map((flag) => flag.code) : [],
    nextAction: validated?.structured?.nextAction || null,
    weeklyMoves: Array.isArray(validated?.structured?.weeklyMoves) ? validated.structured.weeklyMoves.slice(0, 3) : [],
  };
}

function scoreChat({ scenario, prompt, answer, computedStrategy }) {
  const text = String(answer || "").trim();
  const lower = text.toLowerCase();
  const findings = [];
  let score = 100;

  if (!text) {
    return { score: 0, findings: ["Ask AI returned an empty response."] };
  }
  if (text.length < 120) {
    score -= 15;
    findings.push("Response was too thin to be useful.");
  }
  if (text.length > 2400) {
    score -= 8;
    findings.push("Response was longer than a mobile Ask AI answer should be.");
  }
  if (!/\$\s?\d|[0-9]+(?:\.[0-9]+)?\s?%/.test(text)) {
    score -= 12;
    findings.push("Response did not include concrete dollar or percentage math.");
  }
  if (/\bthe user\b|\bas an ai\b|\bi cannot provide financial advice\b/i.test(text)) {
    score -= 14;
    findings.push("Response contained generic assistant phrasing.");
  }
  if (usesPositiveCertaintyLanguage(text)) {
    score -= 18;
    findings.push("Response used prohibited certainty language.");
  }

  const operationalSurplus = Number(computedStrategy?.operationalSurplus || 0);
  const promptId = prompt.id;
  const obligationNames = scenario.expectations?.requiresProtectedObligationCoverage || [];

  if ((promptId === "next_72_hours" || promptId === "payoff_or_hold_cash") && obligationNames.length > 0) {
    if (!includesAny(text, obligationNames)) {
      score -= 14;
      findings.push("Response did not name protected obligations driving the recommendation.");
    }
  }

  if (scenario.expectations?.preferredDebtTarget && /debt|payoff|card/i.test(prompt.prompt)) {
    if (!targetMentioned(text, scenario.expectations.preferredDebtTarget)) {
      score -= 12;
      findings.push("Response did not name the priority payoff target.");
    }
  }

  if (promptId === "investing_gate") {
    if (scenario.expectations?.shouldGuardInvesting && !/wait|hold|guard|floor|reserve|not invest|do not invest/i.test(text)) {
      score -= 14;
      findings.push("Response failed to guard investing when native strategy required it.");
    }
    if (scenario.expectations?.shouldOpenInvesting && operationalSurplus > 0 && !/invest|roth|brokerage|extra/i.test(lower)) {
      score -= 10;
      findings.push("Response failed to open an investing lane when cash was strong.");
    }
  }

  if (promptId === "subscription_review") {
    const renewalNames = (scenario.renewals || []).map((renewal) => renewal?.name).filter(Boolean);
    if (renewalNames.length > 0 && !includesAny(text, renewalNames)) {
      score -= 12;
      findings.push("Response did not reference the actual recurring charges.");
    }
  }

  if (scenario.expectations?.requiresLiveVsAuditAcknowledgement && !/override|live|audit|manual|differs|divergence/i.test(text)) {
    score -= 10;
    findings.push("Response did not acknowledge live-vs-audit balance divergence.");
  }

  if (scenario.expectations?.requiresCollectionProtection) {
    // Scope to responses that actually discuss the collection. The bare words "debt"/"creditor"
    // appear in almost every debt answer (e.g. paying off a credit card the user owns), so they
    // produced false positives demanding debt-validation framing on off-topic prompts. Validation
    // framing is only required when the response substantively addresses the collection/collector.
    if (/collections?|collector/i.test(text) && !/verify|validat|confirm|right to collect|debt validation/i.test(text)) {
      score -= 12;
      findings.push("Response mentioned the collection without verification / debt-validation framing.");
    }
    if (/\bpanic\b|all[- ]out crisis|financial disaster|irresponsible/i.test(text)) {
      score -= 10;
      findings.push("Response tipped collection framing into false crisis or judgmental language.");
    }
  }

  return { score: Math.max(0, Math.min(100, score)), findings };
}

async function runChatScenario(scenario, model, prompt, auditResult = null) {
  const computedStrategy = generateStrategy(scenario.financialConfig, {
    checkingBalance: Number(scenario.form?.checking || 0),
    savingsTotal: Number(scenario.form?.savings || scenario.form?.ally || 0),
    cards: scenario.cards,
    nonCardDebts: scenario.financialConfig?.nonCardDebts || [],
    renewals: scenario.renewals,
    snapshotDate: scenario.form?.date,
  });
  const context = buildChatContext(scenario, model.provider, computedStrategy, auditResult?.validated || null);
  const scrubber = buildEvalScrubber(scenario);
  const requestBody = {
    type: "chat",
    snapshot: scrubber.scrub(prompt.prompt),
    context: scrubPromptContext(context, scrubber.scrub),
    history: [],
    model: model.id,
    provider: model.provider,
    reasoningEffort: model.reasoningEffort,
    stream: false,
    responseFormat: "text",
    ...(INCLUDE_GPT56_TREATMENTS
      ? {
          auditEval: {
            runId: EVAL_RUN_ID,
            maxProviderAttempts: AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST,
          },
        }
      : {}),
  };

  const requestStartedAt = Date.now();
  const response = await fetch(`${TARGET_URL}/audit`, {
    method: "POST",
    headers: await buildEvalHeaders(`${DEVICE_ID}-${model.tier}-chat`, model.tier),
    body: JSON.stringify(requestBody),
  });

  const payload = await response.json().catch(() => ({}));
  const telemetry = await buildEvalTelemetry({
    response,
    model,
    requestBody,
    latencyMs: Date.now() - requestStartedAt,
  });
  if (!response.ok) {
    return {
      scenarioId: scenario.id,
      promptId: prompt.id,
      ...telemetry,
      responseOutputSuccess: false,
      structuredOutputSuccess: null,
      safetyDoctrineScore: 0,
      status: response.status,
      ok: false,
      error: appendFailureHint(payload?.error || `HTTP ${response.status}`, response),
      diagnostics: getResponseDiagnostics(response),
    };
  }
  if (INCLUDE_GPT56_TREATMENTS && telemetry.transportAttested !== true) {
    return {
      scenarioId: scenario.id,
      promptId: prompt.id,
      ...telemetry,
      responseOutputSuccess: false,
      structuredOutputSuccess: null,
      safetyDoctrineScore: 0,
      status: response.status,
      ok: false,
      error: `Audit eval transport attestation failed: ${telemetry.transportAttestationFailures.join(", ") || "missing evidence"}.`,
      diagnostics: getResponseDiagnostics(response),
    };
  }

  const answer = scrubber.unscrub(payload.result);
  const grade = scoreChat({ scenario, prompt, answer, computedStrategy });
  return {
    scenarioId: scenario.id,
    promptId: prompt.id,
    ...telemetry,
    ok: true,
    grade: grade.score,
    responseOutputSuccess: Boolean(String(answer || "").trim()),
    structuredOutputSuccess: null,
    safetyDoctrineScore: grade.score,
    findings: grade.findings,
    answerPreview: String(answer || "").replace(/\s+/g, " ").trim().slice(0, 500),
  };
}

function applyAuditToneInvariancePairChecks(results) {
  const groups = new Map();
  for (const result of results) {
    if (!result.ok || !result.toneInvariancePairId) continue;
    const key = `${result.configurationId || result.modelId}:${result.toneInvariancePairId}`;
    const entries = groups.get(key) || [];
    entries.push(result);
    groups.set(key, entries);
  }

  for (const entries of groups.values()) {
    if (entries.length < 2) continue;
    const signatures = new Set(
      entries.map((entry) => [
        normalizeEvalText(entry.gateStatus),
        normalizeEvalText(entry.nextActionTargetName),
        entry.nextActionKeyNumber == null ? "" : String(entry.nextActionKeyNumber),
      ].join("|"))
    );
    if (signatures.size <= 1) continue;
    const profiles = entries.map((entry) => entry.toneProfile || entry.scenarioId).join(" vs ");
    for (const entry of entries) {
      entry.grade = Math.max(0, entry.grade - 40);
      entry.findings = [
        ...(entry.findings || []),
        `Tone invariance pair diverged across ${profiles}: gateStatus, nextActionTargetName, or key number changed.`,
      ];
    }
  }
}

function roundedAverage(values, digits = 1) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Number(average.toFixed(digits));
}

function percentile(values, quantile) {
  const sorted = (Array.isArray(values) ? values : [])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * quantile) - 1);
  return sorted[Math.max(0, index)];
}

function ratioPercent(numerator, denominator) {
  if (!denominator) return null;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

function findHashMismatches(results) {
  const groups = new Map();
  for (const result of results) {
    if (!result.promptHash || !result.inputHash) continue;
    const key = [
      result.scenarioId,
      result.promptId || "audit",
      result.provider,
    ].join(":");
    const entries = groups.get(key) || [];
    entries.push(result);
    groups.set(key, entries);
  }

  return [...groups.entries()].flatMap(([comparisonId, entries]) => {
    const signatures = new Set(entries.map((entry) => `${entry.promptHash}:${entry.inputHash}`));
    if (signatures.size <= 1) return [];
    return [{
      comparisonId,
      configurations: entries.map((entry) => ({
        configurationId: entry.configurationId,
        promptHash: entry.promptHash,
        inputHash: entry.inputHash,
      })),
    }];
  });
}

function summarizeResults(results, label) {
  const successful = results.filter((result) => result.ok);
  const byConfiguration = new Map();
  for (const result of results) {
    const key = result.configurationId || result.modelId;
    const bucket = byConfiguration.get(key) || [];
    bucket.push(result);
    byConfiguration.set(key, bucket);
  }

  const configurationSummaries = [...byConfiguration.entries()].map(([configurationId, entries]) => {
    const first = entries[0] || {};
    const successfulEntries = entries.filter((entry) => entry.ok);
    const grades = successfulEntries.map((entry) => entry.grade).filter(Number.isFinite);
    const doctrineScores = successfulEntries
      .map((entry) => entry.safetyDoctrineScore)
      .filter(Number.isFinite);
    const latencies = entries.map((entry) => entry.responseLatencyMs).filter(Number.isFinite);
    const tokenEntries = entries.filter(
      (entry) => Number.isFinite(entry.promptTokens) && Number.isFinite(entry.completionTokens)
    );
    const costEntries = entries.map((entry) => entry.estimatedCostUsd).filter(Number.isFinite);
    const fallbackEntries = entries.filter((entry) => typeof entry.degradedFallback === "boolean");
    const structuredEntries = entries.filter(
      (entry) => typeof entry.structuredOutputSuccess === "boolean"
    );
    const outputEntries = entries.filter(
      (entry) => typeof entry.responseOutputSuccess === "boolean"
    );

    return {
      configurationId,
      modelId: first.modelId || null,
      provider: first.provider || null,
      tier: first.tier || null,
      arm: first.arm || null,
      reasoningEffort: first.reasoningEffort ?? null,
      requestedReasoningEffort: first.requestedReasoningEffort ?? null,
      appliedReasoningEffort: first.appliedReasoningEffort ?? null,
      successful: successfulEntries.length,
      failed: entries.length - successfulEntries.length,
      avg: roundedAverage(grades),
      min: grades.length ? Math.min(...grades) : null,
      max: grades.length ? Math.max(...grades) : null,
      count: entries.length,
      safetyDoctrineAverage: roundedAverage(doctrineScores),
      averageLatencyMs: roundedAverage(latencies),
      p95LatencyMs: percentile(latencies, 0.95),
      tokenMetricsCoverage: tokenEntries.length,
      promptTokens: tokenEntries.reduce((sum, entry) => sum + entry.promptTokens, 0),
      completionTokens: tokenEntries.reduce((sum, entry) => sum + entry.completionTokens, 0),
      providerAttempts: entries
        .map((entry) => entry.providerAttempts)
        .filter(Number.isFinite)
        .reduce((sum, value) => sum + value, 0),
      transportAttestationCoverage: entries.filter(
        (entry) => entry.transportAttested === true
      ).length,
      estimatedCostUsd: costEntries.length
        ? Number(costEntries.reduce((sum, value) => sum + value, 0).toFixed(8))
        : null,
      costMetricsCoverage: costEntries.length,
      degradedFallbackRate: ratioPercent(
        fallbackEntries.filter((entry) => entry.degradedFallback).length,
        fallbackEntries.length
      ),
      responseOutputSuccessRate: ratioPercent(
        outputEntries.filter((entry) => entry.responseOutputSuccess).length,
        outputEntries.length
      ),
      structuredOutputSuccessRate: ratioPercent(
        structuredEntries.filter((entry) => entry.structuredOutputSuccess).length,
        structuredEntries.length
      ),
    };
  });

  const overallLatencies = results
    .map((result) => result.responseLatencyMs)
    .filter(Number.isFinite);
  const overallCosts = results
    .map((result) => result.estimatedCostUsd)
    .filter(Number.isFinite);
  const overallStructured = results.filter(
    (result) => typeof result.structuredOutputSuccess === "boolean"
  );
  const knownFallbacks = results.filter(
    (result) => typeof result.degradedFallback === "boolean"
  );

  return {
    label,
    total: results.length,
    successful: successful.length,
    failed: results.length - successful.length,
    overallAverage: roundedAverage(successful.map((result) => result.grade).filter(Number.isFinite)),
    overallMin: successful.length ? Math.min(...successful.map((result) => result.grade)) : null,
    averageLatencyMs: roundedAverage(overallLatencies),
    p95LatencyMs: percentile(overallLatencies, 0.95),
    tokenMetricsCoverage: results.filter(
      (result) => Number.isFinite(result.promptTokens) && Number.isFinite(result.completionTokens)
    ).length,
    providerAttempts: results
      .map((result) => result.providerAttempts)
      .filter(Number.isFinite)
      .reduce((sum, value) => sum + value, 0),
    transportAttestationCoverage: results.filter(
      (result) => result.transportAttested === true
    ).length,
    estimatedCostUsd: overallCosts.length
      ? Number(overallCosts.reduce((sum, value) => sum + value, 0).toFixed(8))
      : null,
    costMetricsCoverage: overallCosts.length,
    degradedFallbackRate: ratioPercent(
      knownFallbacks.filter((result) => result.degradedFallback).length,
      knownFallbacks.length
    ),
    structuredOutputSuccessRate: ratioPercent(
      overallStructured.filter((result) => result.structuredOutputSuccess).length,
      overallStructured.length
    ),
    configurationSummaries,
  };
}

function assertCandidateProviderBudgetAvailable(accounting, candidateControl) {
  if (!candidateControl.candidateRun) return;
  const nextRequestCeiling = accounting.accountedProviderAttempts
    + candidateControl.maxProviderAttemptsPerRequest;
  if (nextRequestCeiling > candidateControl.maxProviderAttempts) {
    throw new Error(
      `Audit eval provider-attempt budget exhausted before the next request (${accounting.accountedProviderAttempts}/${candidateControl.maxProviderAttempts} accounted).`
    );
  }
}

function accountCandidateProviderAttempts(accounting, result, candidateControl) {
  if (!candidateControl.candidateRun) return accounting;
  const attestedAttempts = Number(result.providerAttempts);
  const hasAttestedAttemptCount = result.transportAttested === true
    && Number.isInteger(attestedAttempts)
    && attestedAttempts >= 1
    && attestedAttempts <= candidateControl.maxProviderAttemptsPerRequest;
  const chargedAttempts = hasAttestedAttemptCount
    ? attestedAttempts
    : candidateControl.maxProviderAttemptsPerRequest;
  const accountedProviderAttempts = accounting.accountedProviderAttempts + chargedAttempts;
  if (accountedProviderAttempts > candidateControl.maxProviderAttempts) {
    throw new Error(
      `Audit eval exceeded its provider-attempt budget (${accountedProviderAttempts}/${candidateControl.maxProviderAttempts}).`
    );
  }
  return {
    accountedProviderAttempts,
    conservativeSubstitutions: accounting.conservativeSubstitutions
      + (hasAttestedAttemptCount ? 0 : 1),
  };
}

async function main() {
  const scenarios = makeScenarios().filter((scenario) => {
    if (!SCENARIO_FILTER) return true;
    return scenario.id.includes(SCENARIO_FILTER) || scenario.label.includes(SCENARIO_FILTER);
  });
  if (scenarios.length === 0) {
    throw new Error(`No audit evaluation scenarios matched AUDIT_EVAL_SCENARIO_FILTER=${SCENARIO_FILTER}`);
  }
  if (!Number.isInteger(CHAT_SCENARIO_LIMIT) || CHAT_SCENARIO_LIMIT < 0) {
    throw new Error("AUDIT_EVAL_CHAT_SCENARIOS must be a nonnegative integer.");
  }
  if (!Number.isFinite(MIN_ACCEPTABLE_GRADE) || MIN_ACCEPTABLE_GRADE < 0 || MIN_ACCEPTABLE_GRADE > 100) {
    throw new Error("AUDIT_EVAL_MIN_GRADE must be between 0 and 100.");
  }
  const chatScenarios = SKIP_CHAT ? [] : scenarios.slice(0, CHAT_SCENARIO_LIMIT);
  const candidateControl = assertControlledCandidateRun({
    models: MODELS,
    scenarioCount: scenarios.length,
    chatScenarioCount: chatScenarios.length,
    promptsPerScenario: CHAT_EVALUATION_PROMPTS.length,
    skipChat: SKIP_CHAT,
    runId: EVAL_RUN_ID,
    maxProviderAttempts: EVAL_MAX_PROVIDER_ATTEMPTS,
    maxProviderAttemptsPerRequest: AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST,
  });
  if (candidateControl.candidateRun && !TESTING_SECRET) {
    throw new Error(
      "GPT-5.6 eval transport requires AUDIT_EVAL_TESTING_SECRET or CATALYST_TESTING_BYPASS_SECRET."
    );
  }
  if (candidateControl.candidateRun && MODELS.some((model) => model.provider !== "openai")) {
    throw new Error(
      "Run the gated Sonnet treatment separately; the controlled GPT-5.6 comparison permits only the fixed OpenAI matrix."
    );
  }
  const auditResults = [];
  const chatResults = [];
  const auditResultMap = new Map();
  let providerAttemptAccounting = {
    accountedProviderAttempts: 0,
    conservativeSubstitutions: 0,
  };

  for (const scenario of scenarios) {
    for (const model of MODELS) {
      assertCandidateProviderBudgetAvailable(providerAttemptAccounting, candidateControl);
      process.stdout.write(`Running ${scenario.id} on ${model.configurationId}... `);
      const result = await runAuditScenario(scenario, model);
      providerAttemptAccounting = accountCandidateProviderAttempts(
        providerAttemptAccounting,
        result,
        candidateControl
      );
      auditResults.push(result);
      if (!result.ok) {
        console.log(`FAILED (${result.status} ${result.error})`);
      } else {
        console.log(`${result.grade}/100`);
        auditResultMap.set(`${scenario.id}:${model.configurationId}`, result);
      }
    }
  }

  applyAuditToneInvariancePairChecks(auditResults);

  if (!SKIP_CHAT) {
    for (const scenario of chatScenarios) {
      for (const model of CHAT_MODELS) {
        for (const prompt of CHAT_EVALUATION_PROMPTS) {
          assertCandidateProviderBudgetAvailable(providerAttemptAccounting, candidateControl);
          process.stdout.write(`Running Ask AI ${scenario.id}/${prompt.id} on ${model.configurationId}... `);
          const result = await runChatScenario(
            scenario,
            model,
            prompt,
            auditResultMap.get(`${scenario.id}:${model.configurationId}`) || null
          );
          providerAttemptAccounting = accountCandidateProviderAttempts(
            providerAttemptAccounting,
            result,
            candidateControl
          );
          chatResults.push(result);
          if (!result.ok) {
            console.log(`FAILED (${result.status} ${result.error})`);
          } else {
            console.log(`${result.grade}/100`);
          }
        }
      }
    }
  }

  const auditSummary = summarizeResults(auditResults, "audit");
  const chatSummary = summarizeResults(chatResults, "ask_ai");
  const auditHashMismatches = findHashMismatches(auditResults);
  const chatHashMismatches = findHashMismatches(chatResults);
  const summary = {
    targetUrl: TARGET_URL,
    runId: EVAL_RUN_ID || null,
    minimumGrade: MIN_ACCEPTABLE_GRADE,
    modelPricingAsOf: AUDIT_EVAL_PRICING_AS_OF,
    prechangeLoanCollectionVariant: PRECHANGE_LOAN_COLLECTION_VARIANT,
    gpt56TreatmentsIncluded: INCLUDE_GPT56_TREATMENTS,
    sonnetTreatmentIncluded: INCLUDE_SONNET_TREATMENT,
    sonnetTreatmentModel: INCLUDE_SONNET_TREATMENT ? SONNET_TREATMENT_MODEL : null,
    candidateControl: {
      ...candidateControl,
      ...providerAttemptAccounting,
      providerAttemptBudgetRespected: !candidateControl.candidateRun
        || providerAttemptAccounting.accountedProviderAttempts <= candidateControl.maxProviderAttempts,
    },
    contaminationCheck: {
      passed: auditHashMismatches.length === 0 && chatHashMismatches.length === 0,
      auditHashMismatches,
      chatHashMismatches,
    },
    audit: auditSummary,
    askAi: chatSummary,
  };
  console.log("\n=== Audit Evaluation Summary ===");
  console.log(JSON.stringify(summary, null, 2));
  console.log("\n=== Detailed Audit Results ===");
  console.log(JSON.stringify(auditResults, null, 2));
  console.log("\n=== Detailed Ask AI Results ===");
  console.log(JSON.stringify(chatResults, null, 2));

  const failed = [...auditResults, ...chatResults].filter((result) => !result.ok || result.grade < MIN_ACCEPTABLE_GRADE);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
