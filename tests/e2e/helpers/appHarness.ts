import { expect, type Page, type Route } from "@playwright/test";
import { encrypt } from "../../../src/modules/crypto.js";

const BACKEND_HOST_PATTERN = "(?:api\\.catalystcash\\.app|catalystcash-api\\.portfoliopro-app\\.workers\\.dev)";
const CONFIG_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/config$`);
const MARKET_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/market(?:\\?.*)?$`);
const AUTH_CHALLENGE_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/auth/challenge$`);
const AUTH_SESSION_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/auth/session$`);
const AUDIT_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/audit$`);
const PLAID_LINK_TOKEN_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/plaid/link-token$`);
const PLAID_EXCHANGE_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/plaid/exchange$`);
const PLAID_SYNC_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/api/sync/(status|force|deep|maintain)$`);
const PLAID_ITEMS_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/plaid/items$`);
const REFERRAL_REGISTER_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/referral/register$`);
const PLAID_LINK_CDN_ROUTE = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
const HOUSEHOLD_SYNC_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/api/household/sync$`);
const RECOVERY_VAULT_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/api/recovery-vault$`);

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function derivePbkdf2Hex({
  secret,
  salt,
  iterations,
}: {
  secret: string;
  salt: string;
  iterations: number;
}) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret || "")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(String(salt || "")),
      iterations,
    },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

async function deriveHouseholdAuthToken(householdId: string, passcode: string) {
  return derivePbkdf2Hex({
    secret: String(passcode || "").trim(),
    salt: `household-auth-v2:${String(householdId || "").trim()}`,
    iterations: 200000,
  });
}

async function buildHouseholdIntegrityTag({
  householdId,
  encryptedBlob,
  version,
  requestId,
  authToken,
}: {
  householdId: string;
  encryptedBlob: unknown;
  version: number;
  requestId: string;
  authToken: string;
}) {
  const keyBytes = new Uint8Array(authToken.match(/.{1,2}/g)?.map((segment) => Number.parseInt(segment, 16)) || []);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const envelope = JSON.stringify({
    householdId,
    version,
    requestId,
    encryptedBlob,
  });
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(envelope));
  return bytesToHex(new Uint8Array(signature));
}

export const CORE_JOURNEY_SEED = {
  "onboarding-complete": true,
  "audit-history": [],
  "current-audit": null,
  "move-states": {},
  "financial-config": {
    payFrequency: "bi-weekly",
    payday: "Friday",
    paycheckStandard: 3200,
    paycheckFirstOfMonth: 2800,
    weeklySpendAllowance: 425,
    emergencyFloor: 1200,
    currencyCode: "USD",
  },
};

const E2E_AUDIT_BANK_ACCOUNTS = [
  {
    id: "e2e-checking",
    bank: "E2E Bank",
    accountType: "checking",
    name: "Primary Checking",
    balance: 4600,
  },
  {
    id: "e2e-savings",
    bank: "E2E Bank",
    accountType: "savings",
    name: "Vault Savings",
    balance: 2100,
  },
];

const E2E_AUDIT_CARD_PORTFOLIO = [
  {
    id: "e2e-freedom",
    issuer: "Chase",
    network: "Visa",
    name: "Freedom",
    type: "credit",
    limit: 10000,
    balance: 0,
    apr: 24.99,
  },
];

export const AUDIT_FIXTURE = {
  ensembleThoughtProcess: "ROUTING: [Planning Agent]. CHAIN OF THOUGHT: deterministic e2e fixture.",
  headerCard: {
    status: "GREEN",
    details: ["Cash floor protected", "No acute solvency issue detected"],
  },
  liquidNetWorth: "$8,250.00",
  healthScore: {
    score: 86,
    grade: "B",
    trend: "up",
    summary: "Strong cash coverage with one clear debt-priority move.",
    narrative: "Cash protection is intact. Your clearest next step is to route surplus cash to high-interest debt.",
  },
  alertsCard: ["Protect your floor before discretionary spending."],
  dashboardCard: [
    { category: "Checking", amount: "$4,600.00", status: "Protected" },
    { category: "Vault", amount: "$2,100.00", status: "On track" },
    { category: "Pending", amount: "$225.00", status: "Upcoming" },
    { category: "Debts", amount: "$1,450.00", status: "Pay down" },
    { category: "Available", amount: "$1,325.00", status: "SURPLUS" },
  ],
  weeklyMoves: ["Route $300 to Chase Freedom this week.", "Hold checking above $900 until next payday."],
  radar: [],
  longRangeRadar: [],
  milestones: ["Emergency reserve is over halfway funded."],
  investments: {
    balance: "$12,400.00",
    asOf: "2026-03-13",
    gateStatus: "Open",
    cryptoValue: null,
    netWorth: "$19,200.00",
  },
  nextAction: "Route $300 to Chase Freedom this week and keep checking above $900.",
  spendingAnalysis: null,
  negotiationTargets: [],
};

export const CHAT_RESPONSE =
  "You are safe this week. Keep checking above your floor and route any extra cash to your highest-interest debt first.";

export const SECOND_AUDIT_FIXTURE = {
  ...AUDIT_FIXTURE,
  headerCard: {
    status: "YELLOW",
    details: ["Cash buffer is tighter this cycle", "A near-term bill spike needs attention"],
  },
  healthScore: {
    score: 72,
    grade: "C-",
    trend: "down",
    summary: "Cash flow is tighter and needs a cleaner spending plan.",
    narrative: "You need to slow discretionary spend and route extra cash to immediate obligations.",
  },
  weeklyMoves: ["Pause nonessential spending until your checking buffer recovers."],
  nextAction: "Pause nonessential spending until your checking buffer recovers.",
};

export const SETUP_WIZARD_BACKUP = {
  app: "Catalyst Cash",
  exportedAt: "2026-03-13T12:00:00.000Z",
  data: {
    "financial-config": {
      payFrequency: "bi-weekly",
      payday: "Friday",
      incomeType: "salary",
      paycheckStandard: 3200,
      paycheckFirstOfMonth: 2800,
      weeklySpendAllowance: 425,
      emergencyFloor: 1500,
      greenStatusTarget: 4200,
      emergencyReserveTarget: 18000,
      defaultAPR: 22.99,
      currencyCode: "USD",
      stateCode: "CA",
      birthYear: 1991,
      housingType: "rent",
      monthlyRent: 2100,
      isContractor: true,
      taxBracketPercent: 28,
      trackHSA: true,
      trackCrypto: false,
    },
    "bank-accounts": [
      {
        id: "setup-backup-checking",
        bank: "Backup Bank",
        accountType: "checking",
        name: "Primary Checking",
        balance: 6400,
      },
    ],
    "card-portfolio": [
      {
        id: "setup-backup-card",
        issuer: "Chase",
        network: "Visa",
        name: "Freedom Unlimited",
        limit: 12000,
        balance: 900,
        apr: 24.99,
      },
    ],
    renewals: [
      {
        id: "setup-backup-renewal",
        name: "Netflix",
        amount: 15.49,
        frequency: "monthly",
        dueDate: "2026-03-28",
      },
    ],
    "ai-provider": "backend",
    "ai-model": "gemini-2.5-flash",
  },
};

export function buildStoredAudit(parsed = AUDIT_FIXTURE, overrides: Record<string, unknown> = {}) {
  return {
    ts: 1760000000000,
    date: "2026-03-13",
    provider: "backend",
    model: "gpt-4o-mini",
    parsed,
    moveChecks: {},
    form: {
      date: "2026-03-13",
      checkingBalance: 4600,
      notes: "Seeded e2e audit",
    },
    ...overrides,
  };
}

function chunkString(value: string, size = 80): string[] {
  const chunks: string[] = [];
  for (let index = 0; index < value.length; index += size) {
    chunks.push(value.slice(index, index + size));
  }
  return chunks;
}

const BACKEND_CATCH_ALL_ROUTE = new RegExp(`https://${BACKEND_HOST_PATTERN}/.*`);
const TELEMETRY_PATH_PATTERN = /\/api\/v1\/telemetry\//;

/**
 * Registered FIRST so every later, more specific page.route wins. Guarantees
 * no request to the production backend origins ever leaves the browser:
 * telemetry gets the 204 the client expects, and anything unstubbed gets a
 * 503 so degrade paths run instead of real network calls (which the
 * host-resolver-rules launch flag would dead-end anyway).
 */
async function blockProductionBackend(page: Page) {
  await page.route(BACKEND_CATCH_ALL_ROUTE, async route => {
    const url = route.request().url();
    if (TELEMETRY_PATH_PATTERN.test(url)) {
      await route.fulfill({
        status: 204,
        headers: { "access-control-allow-origin": "*" },
      });
      return;
    }
    // Loud so missing stubs are visible in test output instead of silently
    // depending on production responses.
    console.warn(`[e2e-backend-blocked] ${route.request().method()} ${url}`);
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "e2e_backend_blocked", url }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
}

export async function mockBaseApi(page: Page, gatingMode = "off") {
  await blockProductionBackend(page);

  // Endpoints the app polls outside the flows under test. Previously these
  // silently hit the production worker; the 5xx-retry path in
  // fetchPlaidBackend makes an unstubbed /plaid/items hang the Link flow.
  await page.route(PLAID_ITEMS_ROUTE, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  await page.route(REFERRAL_REGISTER_ROUTE, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  await page.route(CONFIG_ROUTE, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        gatingMode,
        minVersion: "2.0.0",
        platformPolicy: {
          web: {
            secureSecretPersistence: false,
            appLock: false,
            biometricUnlock: false,
            appleSignIn: false,
            cloudBackup: false,
            householdSync: false,
          },
        },
      }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  await page.route(MARKET_ROUTE, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ prices: {} }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  await page.route(AUTH_SESSION_ROUTE, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        token: "e2e-identity-token",
        expiresAt: "2099-01-01T00:00:00.000Z",
        actorId: "actor:e2e",
      }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  await page.route(AUTH_CHALLENGE_ROUTE, async route => {
    const request = route.request();
    const body = request.postDataJSON?.() || {};
    const currentKeyFingerprint =
      body?.publicKeyJwk?.x || "e2e-device-key";
    const nextKeyFingerprint = body?.nextPublicKeyJwk?.x || "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        challengeId: "e2e-challenge",
        nonce: "e2e-nonce",
        keyFingerprint: currentKeyFingerprint,
        nextKeyFingerprint,
        signingPayload: JSON.stringify({
          v: 1,
          aud: "catalystcash-identity-v2",
          challengeId: "e2e-challenge",
          nonce: "e2e-nonce",
          intent: body?.intent || "bootstrap",
          keyFingerprint: currentKeyFingerprint,
          nextKeyFingerprint,
        }),
        expiresAt: "2099-01-01T00:05:00.000Z",
      }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
}

export async function mockAuditApi(page: Page) {
  await page.route(AUDIT_ROUTE, async (route: Route) => {
    const postData = route.request().postDataJSON() as {
      stream?: boolean;
      responseFormat?: "json" | "text";
    };

    if (postData?.stream && postData?.responseFormat === "text") {
      const body = chunkString(CHAT_RESPONSE, 45)
        .map(chunk => `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`)
        .join("") + "data: [DONE]\n\n";
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body,
        headers: {
          "access-control-allow-origin": "*",
          "cache-control": "no-cache",
        },
      });
      return;
    }

    if (postData?.stream) {
      const body = chunkString(JSON.stringify(AUDIT_FIXTURE), 90)
        .map(chunk => `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`)
        .join("") + "data: [DONE]\n\n";
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body,
        headers: {
          "access-control-allow-origin": "*",
          "cache-control": "no-cache",
        },
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: postData?.responseFormat === "text" ? CHAT_RESPONSE : JSON.stringify(AUDIT_FIXTURE),
      }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
        "X-RateLimit-Remaining": "999",
        "X-RateLimit-Limit": "999",
      },
    });
  });
}

export async function mockDelayedChatApi(page: Page, delayMs = 500) {
  await page.route(AUDIT_ROUTE, async (route: Route) => {
    const postData = route.request().postDataJSON() as {
      stream?: boolean;
      responseFormat?: "json" | "text";
    };

    if (postData?.responseFormat === "text") {
      await new Promise(resolve => setTimeout(resolve, delayMs));
      const body = postData?.stream
        ? chunkString(CHAT_RESPONSE, 24)
          .map(chunk => `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`)
          .join("") + "data: [DONE]\n\n"
        : JSON.stringify({ result: CHAT_RESPONSE });
      await route.fulfill({
        status: 200,
        contentType: postData?.stream ? "text/event-stream" : "application/json",
        body,
        headers: {
          "access-control-allow-origin": "*",
          "cache-control": "no-cache",
          "content-type": postData?.stream ? "text/event-stream" : "application/json",
        },
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ result: JSON.stringify(AUDIT_FIXTURE) }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
}

export async function mockAuditApiSequence(page: Page, fixtures: Array<Record<string, unknown>>) {
  let index = 0;
  await page.route(AUDIT_ROUTE, async route => {
    const postData = route.request().postDataJSON() as {
      stream?: boolean;
      responseFormat?: "json" | "text";
    };
    const fixture = fixtures[Math.min(index, fixtures.length - 1)];

    if (postData?.stream && postData?.responseFormat === "text") {
      const body = chunkString(CHAT_RESPONSE, 45)
        .map(chunk => `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`)
        .join("") + "data: [DONE]\n\n";
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body,
        headers: {
          "access-control-allow-origin": "*",
          "cache-control": "no-cache",
        },
      });
      return;
    }

    if (postData?.stream) {
      const body = chunkString(JSON.stringify(fixture), 90)
        .map(chunk => `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`)
        .join("") + "data: [DONE]\n\n";
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body,
        headers: {
          "access-control-allow-origin": "*",
          "cache-control": "no-cache",
        },
      });
      index += 1;
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: postData?.responseFormat === "text" ? CHAT_RESPONSE : JSON.stringify(fixture),
      }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
        "X-RateLimit-Remaining": "999",
        "X-RateLimit-Limit": "999",
      },
    });
    index += 1;
  });
}

export async function mockAuditApiFailure(page: Page, error = "Audit backend unavailable") {
  await page.route(AUDIT_ROUTE, async route => {
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
}

type MockPlaidAccount = {
  id: string;
  name: string;
  official_name?: string;
  type: string;
  subtype: string;
  mask?: string;
};

type MockPlaidFlowOptions = {
  institutionName?: string;
  institutionId?: string;
  accounts?: MockPlaidAccount[];
  balanceAccounts?: Array<Record<string, unknown>>;
  creditLiabilities?: Array<Record<string, unknown>>;
};

const DEFAULT_PLAID_ACCOUNTS: MockPlaidAccount[] = [
  {
    id: "acct-checking-1",
    name: "Plaid Checking",
    official_name: "Plaid Checking",
    type: "depository",
    subtype: "checking",
    mask: "1234",
  },
];

const DEFAULT_PLAID_BALANCE_ACCOUNTS = [
  {
    account_id: "acct-checking-1",
    balances: {
      available: 1200,
      current: 1260,
      limit: null,
      iso_currency_code: "USD",
    },
  },
];

export async function mockPlaidFlow(
  page: Page,
  mode: "success" | "exit" | "exchange-failure" = "success",
  options: MockPlaidFlowOptions = {},
) {
  const institutionName = options.institutionName || "Mock Bank";
  const institutionId = options.institutionId || "ins_mock_bank";
  const accounts = options.accounts || DEFAULT_PLAID_ACCOUNTS;
  const balanceAccounts = options.balanceAccounts || DEFAULT_PLAID_BALANCE_ACCOUNTS;
  const creditLiabilities = options.creditLiabilities || [];

  const plaidFixture = { scenario: mode, institutionName, institutionId, accounts };
  const plaidCdnScript = `
    (() => {
      const fixture = ${JSON.stringify(plaidFixture)};
      const metadata = {
        institution: {
          name: fixture.institutionName,
          institution_id: fixture.institutionId,
        },
        accounts: fixture.accounts,
      };
      const plaid = {
        create: ({ onSuccess, onExit }) => ({
          open: () => {
            window.setTimeout(() => {
              if (fixture.scenario === "exit") {
                if (onExit) onExit(null, metadata);
                return;
              }
              onSuccess("public-sandbox-token", metadata);
            }, 50);
          },
          exit: () => {},
          destroy: () => {},
        }),
      };
      window.Plaid = plaid;
      globalThis.Plaid = plaid;
    })();
  `;

  await page.addInitScript((fixture) => {
    const metadata = {
      institution: {
        name: fixture.institutionName,
        institution_id: fixture.institutionId,
      },
      accounts: fixture.accounts,
    };
    const plaid = {
      create: ({ onSuccess, onExit }) => ({
        open: () => {
          window.setTimeout(() => {
            if (fixture.scenario === "exit") {
              onExit?.(null, metadata);
              return;
            }
            onSuccess("public-sandbox-token", metadata);
          }, 50);
        },
        exit: () => {},
        destroy: () => {},
      }),
    };
    window.Plaid = plaid;
    globalThis.Plaid = plaid;
  }, plaidFixture);

  await page.route(PLAID_LINK_CDN_ROUTE, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: plaidCdnScript,
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/javascript",
      },
    });
  });

  await page.route(PLAID_LINK_TOKEN_ROUTE, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ link_token: "link-sandbox-token" }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  await page.route(PLAID_EXCHANGE_ROUTE, async route => {
    if (mode === "exchange-failure") {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "Token exchange failed: 400" }),
        headers: {
          "access-control-allow-origin": "*",
          "content-type": "application/json",
        },
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: "access-sandbox-token",
        item_id: "item-mock-bank-1",
      }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  await page.route(PLAID_SYNC_ROUTE, async route => {
    const syncStatusPayload = {
      ok: true,
      success: true,
      hasData: true,
      last_synced_at: "2026-03-13T12:00:00.000Z",
      balances: {
        accounts: balanceAccounts,
      },
      liabilities: {
        accounts: balanceAccounts,
        liabilities: {
          credit: creditLiabilities,
        },
      },
      transactions: {
        transactions: [],
      },
    };

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(syncStatusPayload),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
}

type MockRevenueCatMode = "success" | "cancel" | "restore-success" | "restore-empty" | "unavailable";

export async function installMockRevenueCat(
  page: Page,
  mode: MockRevenueCatMode = "success",
  initialCustomerInfo: unknown = null,
) {
  await page.addInitScript((input: { mode: MockRevenueCatMode; customerInfo: unknown }) => {
    type RevenueCatMockState = {
      mode: MockRevenueCatMode;
      purchaseCalls: string[];
      restoreCalls: number;
      customerInfo: unknown;
    };

    const productIds = {
      monthly: "com.catalystcash.pro.monthly",
      yearly: "com.catalystcash.pro.yearly",
      lifetime: "com.catalystcash.pro.lifetime",
    };
    const state: RevenueCatMockState = {
      mode: input.mode,
      purchaseCalls: [],
      restoreCalls: 0,
      customerInfo: input.customerInfo,
    };
    const buildCustomerInfo = (plan = "yearly", entitlementId = "Catalyst Cash Pro") => {
      const productIdentifier = productIds[plan as keyof typeof productIds] || productIds.yearly;
      const purchaseDate = "2026-03-13T12:00:00.000Z";
      return {
        appUserId: "cc_e2e_revenuecat",
        entitlements: {
          active: {
            [entitlementId]: {
              productIdentifier,
              latestPurchaseDate: purchaseDate,
              originalPurchaseDate: purchaseDate,
              expirationDate: plan === "lifetime" ? null : "2099-01-01T00:00:00.000Z",
            },
          },
        },
      };
    };

    const runtime = window as Window & {
      __E2E_REVENUECAT_STATE__?: RevenueCatMockState;
      __E2E_REVENUECAT__?: {
        availablePlans: string[];
        customerInfo: () => Promise<unknown>;
        getProPurchaseOptions: () => Promise<{ status: string; options: Array<Record<string, unknown>> }>;
        purchaseProPlan: (input: { plan?: string; entitlementId?: string }) => Promise<false | null | { customerInfo: unknown }>;
        restorePurchases: (input: { entitlementId?: string }) => Promise<false | null | { customerInfo: unknown }>;
      };
    };

    runtime.__E2E_REVENUECAT_STATE__ = state;
    runtime.__E2E_REVENUECAT__ = {
      availablePlans: ["monthly", "yearly", "lifetime"],
      customerInfo: async () => state.customerInfo,
      getProPurchaseOptions: async () => ({
        status: "ready",
        options: (["monthly", "yearly", "lifetime"] as const).map((plan) => ({
          plan,
          source: "store_product",
          purchaseToken: `e2e-${plan}`,
          introEligibilityStatus: plan === "yearly" ? "eligible" : "no_intro_offer",
          product: {
            identifier: productIds[plan],
            title: `Catalyst Cash Pro ${plan}`,
            price: plan === "monthly" ? 9.99 : plan === "yearly" ? 89.99 : 199.99,
            priceString: plan === "monthly" ? "$9.99" : plan === "yearly" ? "$89.99" : "$199.99",
            currencyCode: "USD",
            subscriptionPeriod: plan === "monthly" ? "P1M" : plan === "yearly" ? "P1Y" : null,
            pricePerWeekString: null,
            pricePerMonthString: plan === "yearly" ? "$7.50" : null,
            pricePerYearString: plan === "yearly" ? "$89.99" : null,
            productCategory: plan === "lifetime" ? "NON_SUBSCRIPTION" : "SUBSCRIPTION",
            productType: plan === "lifetime" ? "NON_CONSUMABLE" : "AUTO_RENEWABLE_SUBSCRIPTION",
            introPrice: plan === "yearly"
              ? { price: 0, priceString: "$0.00", cycles: 1, period: "P1W", periodUnit: "WEEK", periodNumberOfUnits: 1 }
              : null,
          },
        })),
      }),
      purchaseProPlan: async ({ plan = "yearly", entitlementId = "Catalyst Cash Pro" }) => {
        state.purchaseCalls.push(plan);
        if (state.mode === "cancel") return false;
        if (state.mode === "unavailable") return null;
        state.customerInfo = buildCustomerInfo(plan, entitlementId);
        return { customerInfo: state.customerInfo };
      },
      restorePurchases: async ({ entitlementId = "Catalyst Cash Pro" }) => {
        state.restoreCalls += 1;
        if (state.mode === "restore-empty" || state.mode === "cancel") return false;
        if (state.mode === "unavailable") return null;
        state.customerInfo = buildCustomerInfo("yearly", entitlementId);
        return { customerInfo: state.customerInfo };
      },
    };
    (globalThis as typeof globalThis & {
      __E2E_REVENUECAT_STATE__?: RevenueCatMockState;
      __E2E_REVENUECAT__?: typeof runtime.__E2E_REVENUECAT__;
    }).__E2E_REVENUECAT_STATE__ = state;
    (globalThis as typeof globalThis & {
      __E2E_REVENUECAT__?: typeof runtime.__E2E_REVENUECAT__;
    }).__E2E_REVENUECAT__ = runtime.__E2E_REVENUECAT__;
  }, { mode, customerInfo: initialCustomerInfo });
}

export async function setMockRevenueCatCustomerInfo(page: Page, customerInfo: unknown) {
  await page.evaluate((nextCustomerInfo) => {
    const runtime = window as Window & {
      __E2E_REVENUECAT_STATE__?: { customerInfo?: unknown };
    };
    if (runtime.__E2E_REVENUECAT_STATE__) {
      runtime.__E2E_REVENUECAT_STATE__.customerInfo = nextCustomerInfo;
    }
  }, customerInfo);
}

export async function setMockRevenueCatMode(page: Page, mode: MockRevenueCatMode) {
  await page.evaluate((nextMode: MockRevenueCatMode) => {
    const runtime = window as Window & {
      __E2E_REVENUECAT_STATE__?: { mode: MockRevenueCatMode };
    };
    if (runtime.__E2E_REVENUECAT_STATE__) {
      runtime.__E2E_REVENUECAT_STATE__.mode = nextMode;
    }
  }, mode);
}

export async function seedStorage(page: Page, seed: Record<string, unknown>) {
  await page.addInitScript((payload: Record<string, unknown>) => {
    if (window.sessionStorage.getItem("__e2e_seeded__") !== "1") {
      window.localStorage.clear();
      window.sessionStorage.clear();
    }
    Object.entries(payload).forEach(([key, value]) => {
      const serialized = JSON.stringify(value);
      window.localStorage.setItem(key, serialized);
      window.localStorage.setItem(`CapacitorStorage.${key}`, serialized);
    });
    window.sessionStorage.setItem("__e2e_seeded__", "1");
  }, seed);
}

export async function writeAppStorage(page: Page, key: string, value: unknown) {
  await page.evaluate(
    async ({ storageKey, storageValue }) => {
      const preferences = (window as Window & {
        Capacitor?: {
          Plugins?: {
            Preferences?: {
              set: (input: { key: string; value: string }) => Promise<void>;
            };
          };
        };
      }).Capacitor?.Plugins?.Preferences;

      const serialized = JSON.stringify(storageValue);
      if (preferences?.set) {
        await preferences.set({ key: storageKey, value: serialized });
      }

      window.localStorage.setItem(storageKey, serialized);
      window.localStorage.setItem(`CapacitorStorage.${storageKey}`, serialized);
    },
    { storageKey: key, storageValue: value },
  );
}

export async function readAppStorage(page: Page, key: string) {
  return page.evaluate(async (storageKey) => {
    const preferences = (window as Window & {
      Capacitor?: {
        Plugins?: {
          Preferences?: {
            get: (input: { key: string }) => Promise<{ value?: string | null }>;
          };
        };
      };
    }).Capacitor?.Plugins?.Preferences;

    if (preferences?.get) {
      const result = await preferences.get({ key: storageKey });
      return result?.value ? JSON.parse(result.value) : null;
    }

    const raw = window.localStorage.getItem(storageKey) ?? window.localStorage.getItem(`CapacitorStorage.${storageKey}`);
    return raw ? JSON.parse(raw) : null;
  }, key);
}

export async function openAuditComposer(page: Page) {
  await ensureAuditReadyPortfolio(page);
  await page.getByRole("tab", { name: "Audit", exact: true }).click();
  const weeklyAuditHeading = page.getByRole("heading", { name: "Weekly Audit" });
  const runNewAuditButton = page.getByRole("button", { name: "Run New Audit", exact: true });

  if (!(await weeklyAuditHeading.isVisible().catch(() => false))) {
    await expect(runNewAuditButton).toBeVisible({ timeout: 5000 });
    await runNewAuditButton.click();
  }

  await expect(weeklyAuditHeading).toBeVisible();
  await expect(page.getByRole("heading", { name: /Checking(?: & Cash)?/ }).first()).toBeVisible();
  await includeAuditReadySections(page);
}

async function ensureAuditReadyPortfolio(page: Page) {
  const bankAccounts = await readAppStorage(page, "bank-accounts");
  const cardPortfolio = await readAppStorage(page, "card-portfolio");
  const existingBankAccounts = Array.isArray(bankAccounts) ? (bankAccounts as Record<string, unknown>[]) : [];
  const existingCardPortfolio = Array.isArray(cardPortfolio) ? (cardPortfolio as Record<string, unknown>[]) : [];
  let changed = false;
  let nextBankAccounts = existingBankAccounts;
  let nextCardPortfolio = existingCardPortfolio;

  const hasChecking = existingBankAccounts.some((account) => account.accountType === "checking");
  const hasSavings = existingBankAccounts.some((account) => account.accountType === "savings");

  if (!hasChecking || !hasSavings) {
    const accountMap = new Map<string, Record<string, unknown>>();
    for (const account of existingBankAccounts) {
      if (typeof account.id === "string" && account.id) {
        accountMap.set(account.id, account);
      }
    }
    for (const account of E2E_AUDIT_BANK_ACCOUNTS) {
      accountMap.set(account.id, account);
    }
    nextBankAccounts = Array.from(accountMap.values());
    await writeAppStorage(page, "bank-accounts", nextBankAccounts);
    changed = true;
  }

  const hasCreditCard = existingCardPortfolio.some((card) => card.type === "credit" && Number(card.limit || 0) > 0);

  if (!hasCreditCard) {
    const cardMap = new Map<string, Record<string, unknown>>();
    for (const card of existingCardPortfolio) {
      if (typeof card.id === "string" && card.id) {
        cardMap.set(card.id, card);
      }
    }
    for (const card of E2E_AUDIT_CARD_PORTFOLIO) {
      cardMap.set(card.id, card);
    }
    nextCardPortfolio = Array.from(cardMap.values());
    await writeAppStorage(page, "card-portfolio", nextCardPortfolio);
    changed = true;
  }

  if (changed) {
    await page.addInitScript(
      ({ seededBankAccounts, seededCardPortfolio }) => {
        const writeSeed = (key: string, value: unknown) => {
          const serialized = JSON.stringify(value);
          window.localStorage.setItem(key, serialized);
          window.localStorage.setItem(`CapacitorStorage.${key}`, serialized);
        };

        writeSeed("bank-accounts", seededBankAccounts);
        writeSeed("card-portfolio", seededCardPortfolio);
      },
      { seededBankAccounts: nextBankAccounts, seededCardPortfolio: nextCardPortfolio },
    );
    await page.reload();
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  }
}

async function clickButtonIfVisible(page: Page, name: RegExp | string) {
  const button = page.getByRole("button", { name }).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click({ force: true });
    return true;
  }
  return false;
}

async function includeAuditReadySections(page: Page) {
  await clickButtonIfVisible(page, /Add checking & cash account/i);
  await clickButtonIfVisible(page, /Add savings & vault account/i);

  const runAuditButton = page.getByRole("button", { name: /Run (Catalyst|Weekly) Audit/ });
  await expect(runAuditButton).toBeEnabled({ timeout: 5000 });
}

export async function openSettingsMenu(page: Page, menuName: RegExp | string) {
  await page.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const menuButton = page.getByRole("button", { name: menuName }).first();
  await expect(menuButton).toBeVisible();
  await menuButton.click();
  if (menuName instanceof RegExp && menuName.test("Backup & Sync")) {
    await expect(page.getByText("Backup & restore").first()).toBeVisible();
  }
}

export async function factoryResetFromBackupSettings(page: Page) {
  if (await page.getByRole("heading", { name: "Backup & Data" }).count() === 0) {
    const backupMenu = page.getByRole("button", { name: /Backup & Sync/i }).first();
    await expect(backupMenu).toBeVisible();
    await backupMenu.click();
    await expect(page.getByText("Backup & restore").first()).toBeVisible();
  }

  const factoryReset = page.getByRole("button", { name: "Factory Reset" });
  if (await factoryReset.count() === 0) {
    const dangerZoneDetails = page.locator("details").filter({ hasText: "Danger zone" }).first();
    const dangerZoneSummary = dangerZoneDetails.locator("summary");
    await expect(dangerZoneSummary).toBeVisible();
    await dangerZoneSummary.click({ force: true });
    if (await factoryReset.count() === 0) {
      await dangerZoneDetails.evaluate((details: HTMLDetailsElement) => {
        details.open = true;
      });
    }
    await expect(factoryReset).toBeVisible();
  }
  await factoryReset.scrollIntoViewIfNeeded();
  await expect(factoryReset).toBeVisible();
  await factoryReset.evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByText("Wipe EVERYTHING and reset to defaults?")).toBeVisible();
  await page.getByRole("button", { name: "Wipe Data" }).evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByRole("button", { name: /Full Setup/i })).toBeVisible({ timeout: 10000 });
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function getSettingsRowInput(page: Page, label: string) {
  const labelPattern = new RegExp(`^${escapeRegex(label)}$`, "i");
  return page
    .getByText(labelPattern)
    .first()
    .locator("xpath=ancestor::*[.//input][1]")
    .locator("input:visible")
    .first();
}

export function getWizardFieldInput(page: Page, label: RegExp | string) {
  return page
    .getByText(label)
    .locator("xpath=ancestor::div[1]")
    .locator("input:visible")
    .first();
}

const fullSetupButtonName = /Full Setup/i;
const quickSetupButtonName = /Quick/i;
const legalAgreementCheckboxName = "Accept Terms of Service and Privacy Policy";
const continueButtonName = /Continue/i;
const nextButtonName = /Next/i;
const dashboardButtonName = "Dashboard";

export async function openImportFromWelcome(page: Page) {
  await expect(page.getByRole("heading", { name: "Welcome" })).toBeVisible();
  await page.getByRole("checkbox", { name: legalAgreementCheckboxName }).check();
  await page.getByRole("button", { name: "Restore or Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Import Data" })).toBeVisible();
  await page.getByRole("button", { name: /Returning user\? Restore or import data/i }).click();
  await expect(page.getByText("Restore from Backup", { exact: true })).toBeVisible();
}

export async function enterFullSetup(page: Page) {
  const fullSetupButton = page.getByRole("button", { name: fullSetupButtonName });
  await expect(fullSetupButton).toBeVisible({ timeout: 10000 });
  await page.getByRole("checkbox", { name: legalAgreementCheckboxName }).click();
  await fullSetupButton.click();
  await expect(page.getByRole("heading", { name: "Your Focus" })).toBeVisible();
  await page.getByRole("checkbox", { name: /^Get Out of Debt/ }).click();
  const allSectionsButton = page.getByRole("button", { name: /^Include All Setup Sections/ });
  if (await allSectionsButton.getAttribute("aria-pressed") !== "true") {
    await allSectionsButton.click();
  }
  await page.getByRole("button", { name: "Shape My Setup" }).click();
  await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Import Data" })).toHaveCount(0);
}

export async function completeOnboarding(page: Page, destination: "dashboard" | "audit" = "dashboard") {
  await page.goto("/");

  await enterFullSetup(page);
  await page.getByRole("button", { name: nextButtonName }).click();

  for (const heading of ["Debt Snapshot", "Recurring Costs", "Cards", "Cash Safety"]) {
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
  }

  await expect(page.getByRole("heading", { name: "Your Starting Point" })).toBeVisible();
  await page.getByRole("button", { name: continueButtonName }).click();
  await expect.poll(() => readAppStorage(page, "plan-baseline"), { timeout: 5000 }).not.toBeNull();
  await expect(page.getByRole("heading", { name: "Connections & Security" })).toHaveCount(0);

  const trialOffer = page.getByRole("heading", { name: /your first week is on us/i });
  await trialOffer.waitFor({ state: "visible", timeout: 1500 }).catch(() => undefined);
  if (await trialOffer.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Continue Free", exact: true }).click();
  }

  // The success dialog must preserve truth: setup is saved, but no audit exists yet.
  await expect(page.getByRole("dialog", { name: "Setup Complete" })).toBeVisible({ timeout: 10000 });
  if (destination === "audit") {
    await page.getByRole("button", { name: "Run First Audit", exact: true }).click();
  } else {
    await page.getByRole("button", { name: dashboardButtonName, exact: true }).click();
  }

  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  if (destination === "audit") {
    await expect(page.getByRole("tab", { name: "Audit", selected: true })).toBeVisible();
  } else {
    await expect(page.getByRole("tab", { name: "Home", selected: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
  }
}

export async function completeOnboardingFast(page: Page) {
  await page.goto("/");

  const quickSetupButton = page.getByRole("button", { name: quickSetupButtonName });
  await expect(quickSetupButton).toBeVisible();
  await page.getByRole("checkbox", { name: legalAgreementCheckboxName }).click();
  await quickSetupButton.click();
  await expect(page.getByRole("heading", { name: "Your Focus" })).toBeVisible();
  await page.getByRole("checkbox", { name: /^Just Looking Around/ }).click();
  const allSectionsButton = page.getByRole("button", { name: /^Include All Setup Sections/ });
  if (await allSectionsButton.getAttribute("aria-pressed") === "true") {
    await allSectionsButton.click();
  }
  await page.getByRole("button", { name: "Shape My Setup" }).click();
  await expect(page.getByRole("heading", { name: "Quick Start" })).toBeVisible();
  await getWizardFieldInput(page, /Typical Paycheck/i).fill("3200");
  await getWizardFieldInput(page, /Weekly Spend Allowance/i).fill("425");
  // Explore-only Quick Start keeps the shortest path: straight to the dashboard.
  await page.getByRole("button", { name: "Save & Go to Dashboard" }).click();

  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible({ timeout: 10000 });
}

export async function installMockNativeSecureStorage(
  page: Page,
  initialSecrets: Record<string, string> = {},
  securityState: Partial<{
    appPasscode: string;
    requireAuth: boolean;
    useFaceId: boolean;
    lockTimeout: number;
  }> = {},
  platform = "ios",
) {
  await page.addInitScript(
    (
      secrets: Record<string, string>,
      initialSecurityState: Partial<{
        appPasscode: string;
        requireAuth: boolean;
        useFaceId: boolean;
        lockTimeout: number;
      }>,
      runtimePlatform: string,
    ) => {
    const persistedSecretsKey = "__e2e_secure_store_state__";
    const persistedEntries = (() => {
      try {
        const raw = window.localStorage.getItem(persistedSecretsKey);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" ? Object.entries(parsed) : null;
      } catch {
        return null;
      }
    })();
    const secureState = new Map(persistedEntries || Object.entries(secrets));
    const persistSecureState = () => {
      try {
        window.localStorage.setItem(
          persistedSecretsKey,
          JSON.stringify(Object.fromEntries(secureState.entries())),
        );
      } catch {
        // Ignore test-only storage failures.
      }
    };
    persistSecureState();
    const secureOverride = {
      enabled: true,
      plugin: {
        get: async ({ key }: { key: string }) => ({
          value: secureState.has(key) ? secureState.get(key) ?? null : null,
        }),
        set: async ({ key, value }: { key: string; value: string }) => {
          secureState.set(key, value);
          persistSecureState();
          return { value: true };
        },
        remove: async ({ key }: { key: string }) => {
          secureState.delete(key);
          persistSecureState();
          return { value: true };
        },
      },
    };

    (window as Window & {
      __E2E_SECURE_STORE__?: {
        enabled: boolean;
        plugin: {
          get: (input: { key: string }) => Promise<{ value: string | null }>;
          set: (input: { key: string; value: string }) => Promise<{ value: boolean }>;
          remove: (input: { key: string }) => Promise<{ value: boolean }>;
        };
      };
    }).__E2E_SECURE_STORE__ = secureOverride;
    (globalThis as typeof globalThis & { __E2E_SECURE_STORE__?: typeof secureOverride }).__E2E_SECURE_STORE__ =
      secureOverride;
    const securityOverride = {
      storageStatus: {
        platform: "native" as const,
        available: true,
        mode: "native-secure" as const,
        canPersistSecrets: true,
        isHardwareBacked: true,
        message: "",
      },
      ...initialSecurityState,
    };
    (window as Window & { __E2E_SECURITY_STATE__?: typeof securityOverride }).__E2E_SECURITY_STATE__ =
      securityOverride;
    (globalThis as typeof globalThis & { __E2E_SECURITY_STATE__?: typeof securityOverride }).__E2E_SECURITY_STATE__ =
      securityOverride;
    (window as Window & { __E2E_HOUSEHOLD_SYNC_DELAY__?: number }).__E2E_HOUSEHOLD_SYNC_DELAY__ = 250;
    (globalThis as typeof globalThis & { __E2E_HOUSEHOLD_SYNC_DELAY__?: number }).__E2E_HOUSEHOLD_SYNC_DELAY__ =
      250;
    (window as Window & { __E2E_PLATFORM__?: string }).__E2E_PLATFORM__ = runtimePlatform;
    (globalThis as typeof globalThis & { __E2E_PLATFORM__?: string }).__E2E_PLATFORM__ = runtimePlatform;
    },
    initialSecrets,
    securityState,
    platform,
  );
}

export function mockHouseholdSyncApi(page: Page) {
  const pushes: Array<Record<string, unknown>> = [];
  const fetches: Array<Record<string, unknown>> = [];
  let remoteRecord: null | {
    householdId: string;
    encryptedBlob: string;
    integrityTag: string;
    version: number;
    requestId: string;
    lastUpdatedAt: string;
  } = null;

  page.route(HOUSEHOLD_SYNC_ROUTE, async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (body.action === "push") {
      pushes.push(body);
      remoteRecord = {
        householdId: String(body.householdId || ""),
        encryptedBlob: String(body.encryptedBlob || ""),
        integrityTag: String(body.integrityTag || ""),
        version: Number(body.version || 0),
        requestId: String(body.requestId || ""),
        lastUpdatedAt: "2026-03-15T23:30:00.000Z",
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, version: remoteRecord.version }),
        headers: {
          "access-control-allow-origin": "*",
          "content-type": "application/json",
        },
      });
      return;
    }

    if (body.action === "fetch") {
      fetches.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          remoteRecord
            ? {
                ok: true,
                hasData: true,
                encryptedBlob: remoteRecord.encryptedBlob,
                integrityTag: remoteRecord.integrityTag,
                version: remoteRecord.version,
                requestId: remoteRecord.requestId,
                lastUpdatedAt: remoteRecord.lastUpdatedAt,
              }
            : {
                ok: true,
                hasData: false,
              },
        ),
        headers: {
          "access-control-allow-origin": "*",
          "content-type": "application/json",
        },
      });
      return;
    }

    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: "unsupported_action" }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });

  return {
    pushes,
    fetches,
    get remoteRecord() {
      return remoteRecord;
    },
    setRemoteRecord(nextRecord: typeof remoteRecord) {
      remoteRecord = nextRecord;
    },
  };
}

export function mockRecoveryVaultApi(page: Page, backupPayload = SETUP_WIZARD_BACKUP) {
  page.route(RECOVERY_VAULT_ROUTE, async route => {
    const body = route.request().postDataJSON() as {
      action?: string;
      recoveryId?: string;
      authToken?: string;
    };

    if (body?.action === "fetch" && body?.recoveryId === "CC-ABCDE-FGHIJ" && body?.authToken) {
      const encryptedBlob = await encrypt(JSON.stringify(backupPayload), "ABCD-EFGH-IJKL-MNOP");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          hasData: true,
          encryptedBlob: JSON.stringify(encryptedBlob),
        }),
        headers: {
          "access-control-allow-origin": "*",
          "content-type": "application/json",
        },
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ hasData: false }),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
}

export async function seedHouseholdRemoteRecord(
  householdApi: ReturnType<typeof mockHouseholdSyncApi>,
  {
    householdId,
    passcode,
    payload,
    version = 1,
    requestId = "e2e-seeded-request",
    lastUpdatedAt = "2026-03-15T23:30:00.000Z",
  }: {
    householdId: string;
    passcode: string;
    payload: Record<string, unknown>;
    version?: number;
    requestId?: string;
    lastUpdatedAt?: string;
  },
) {
  const encryptedBlob = await encrypt(JSON.stringify(payload), passcode);
  const authToken = await deriveHouseholdAuthToken(householdId, passcode);
  const integrityTag = await buildHouseholdIntegrityTag({
    householdId,
    encryptedBlob,
    version,
    requestId,
    authToken,
  });

  householdApi.setRemoteRecord({
    householdId,
    encryptedBlob,
    integrityTag,
    version,
    requestId,
    lastUpdatedAt,
  });
}

export async function setTabScrollTop(page: Page, tabId: string, value: number) {
  await page.locator(`.snap-page[data-tabid="${tabId}"]`).evaluate((element, nextTop) => {
    const host = element as HTMLDivElement;
    const descendants = Array.from(host.querySelectorAll<HTMLElement>("*"));
    const scrollTarget =
      descendants.find(node => node.scrollHeight - node.clientHeight > 24 && node.clientHeight > 0) || host;
    scrollTarget.scrollTop = Number(nextTop);
  }, value);
}

export async function getTabScrollTop(page: Page, tabId: string) {
  return page.locator(`.snap-page[data-tabid="${tabId}"]`).evaluate((element) => {
    const host = element as HTMLDivElement;
    const descendants = Array.from(host.querySelectorAll<HTMLElement>("*"));
    const scrollTarget =
      descendants.find(node => node.scrollHeight - node.clientHeight > 24 && node.clientHeight > 0) || host;
    return scrollTarget.scrollTop;
  });
}
