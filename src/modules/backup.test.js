import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_HISTORY_RETENTION_LIMIT } from "./auditPersistence.js";
import { FULL_PROFILE_QA_BANKS, FULL_PROFILE_QA_CARDS, FULL_PROFILE_QA_RENEWALS } from "./qaSeed.js";

const LAST_CLOUD_BACKUP_TS_KEY = "last-backup-ts";
const LAST_PORTABLE_BACKUP_TS_KEY = "last-portable-backup-ts";
const LAST_PORTABLE_BACKUP_KIND_KEY = "last-portable-backup-kind";

const {
  dbStore,
  nativeExport,
  encrypt,
  decrypt,
  isEncrypted,
} = vi.hoisted(() => ({
  dbStore: new Map(),
  nativeExport: vi.fn(),
  encrypt: vi.fn(async payload => ({ encrypted: payload })),
  decrypt: vi.fn(async envelope => envelope.__plaintext || ""),
  isEncrypted: vi.fn(payload => Boolean(payload?.__encrypted)),
}));

vi.mock("./utils.js", () => ({
  db: {
    keys: vi.fn(async () => Array.from(dbStore.keys())),
    get: vi.fn(async key => (dbStore.has(key) ? dbStore.get(key) : null)),
    set: vi.fn(async (key, value) => {
      dbStore.set(key, value);
    }),
    del: vi.fn(async (key) => {
      dbStore.delete(key);
    }),
  },
}));

vi.mock("./nativeExport.js", () => ({
  nativeExport,
}));

vi.mock("./crypto.js", () => ({
  encrypt,
  decrypt,
  isEncrypted,
}));

vi.mock("./logger.js", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("./plaid/matching.js", () => ({
  ensureConnectionAccountsPresent: vi.fn((connection, cards = [], bankAccounts = [], _cardCatalog = null, plaidInvestments = []) => {
    const nextCards = [...cards];
    const nextBankAccounts = [...bankAccounts];
    let importedCards = 0;
    let importedBankAccounts = 0;

    for (const account of connection?.accounts || []) {
      if (account?.type === "credit" && !nextCards.some((card) => card._plaidAccountId === account.plaidAccountId)) {
        nextCards.push({
          id: `plaid_${account.plaidAccountId}`,
          institution: connection.institutionName,
          name: account.officialName || account.name,
          _plaidAccountId: account.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidBalance: null,
        });
        importedCards++;
      }
      if (account?.type === "depository" && !nextBankAccounts.some((bank) => bank._plaidAccountId === account.plaidAccountId)) {
        nextBankAccounts.push({
          id: `plaid_${account.plaidAccountId}`,
          bank: connection.institutionName,
          name: account.officialName || account.name,
          accountType: account.subtype === "savings" ? "savings" : "checking",
          _plaidAccountId: account.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidBalance: null,
        });
        importedBankAccounts++;
      }
    }

    return {
      updatedCards: nextCards,
      updatedBankAccounts: nextBankAccounts,
      updatedPlaidInvestments: plaidInvestments,
      importedCards,
      importedBankAccounts,
      importedPlaidInvestments: 0,
    };
  }),
}));

vi.mock("./plaid/connectionPortfolio.js", () => ({
  materializeManualFallbackForConnections: vi.fn((cards = [], bankAccounts = [], connectionIds = []) => {
    const reconnectIds = new Set(connectionIds.map((id) => String(id)));
    return {
      updatedCards: cards.map((card) =>
        reconnectIds.has(String(card?._plaidConnectionId || ""))
          ? { ...card, _plaidManualFallback: true }
          : card
      ),
      updatedBankAccounts: bankAccounts.map((account) =>
        reconnectIds.has(String(account?._plaidConnectionId || ""))
          ? { ...account, _plaidManualFallback: true }
          : account
      ),
      changed: true,
    };
  }),
  removeDisconnectedPlaidPortfolioRecords: vi.fn((cards = [], bankAccounts = [], plaidInvestments = [], connectionIds = [], options = {}) => {
    const targetIds = new Set((connectionIds || []).map((id) => String(id || "").trim()).filter(Boolean));
    const shouldRemove = (record) => {
      const connectionId = String(record?._plaidConnectionId || "").trim();
      const detachedReason = String(record?._plaidDetachedReason || "").trim();
      return (
        (connectionId && targetIds.has(connectionId)) ||
        (options.removeDetachedManualFallbacks === true &&
          record?._plaidManualFallback === true &&
          detachedReason !== "user_keep_manual" &&
          /^plaid_/i.test(String(record?.id || "")) &&
          !connectionId &&
          !String(record?._plaidAccountId || "").trim())
      );
    };
    const updatedCards = cards.filter((card) => !shouldRemove(card));
    const updatedBankAccounts = bankAccounts.filter((account) => !shouldRemove(account));
    const updatedPlaidInvestments = plaidInvestments.filter((investment) => !shouldRemove(investment));
    return {
      updatedCards,
      updatedBankAccounts,
      updatedPlaidInvestments,
      cardsChanged: updatedCards.length !== cards.length,
      bankAccountsChanged: updatedBankAccounts.length !== bankAccounts.length,
      plaidInvestmentsChanged: updatedPlaidInvestments.length !== plaidInvestments.length,
      removedCards: cards.length - updatedCards.length,
      removedBankAccounts: bankAccounts.length - updatedBankAccounts.length,
      removedPlaidInvestments: plaidInvestments.length - updatedPlaidInvestments.length,
    };
  }),
}));

vi.mock("./plaid/connectionState.js", async () => {
  const actual = await vi.importActual("./plaid/connectionState.js");
  return {
    ...actual,
    getDisconnectedPlaidItemIds: vi.fn(async () => new Set(dbStore.get("plaid-disconnected-item-ids") || [])),
  };
});

import {
  buildBackupPayload,
  detectDestructiveBackupRegression,
  exportBackup,
  getBackupSnapshotPayload,
  getCloudBackupBlockReason,
  importBackup,
  inspectBackupReadinessPayload,
  isSupportedBackupFile,
  mergeUniqueById,
  performCloudBackup,
  restoreBackupPayload,
  sanitizeBackupPortfolioData,
  shouldRunAutoBackup,
} from "./backup.js";

class MockFileReader {
  onload = null;
  onerror = null;

  readAsText(file) {
    queueMicrotask(() => {
      if (!file || typeof file.__text !== "string") {
        this.onerror?.(new Error("read failed"));
        return;
      }
      this.onload?.({ target: { result: file.__text } });
    });
  }
}

function legacyAudit(ts = "audit-1") {
  return {
    date: "2026-05-18",
    ts,
    form: { date: "2026-05-18" },
    parsed: {
      status: "GREEN",
      mode: "FULL",
      sections: {
        nextAction: "Fund Roth IRA\nSend $2,175.00 from Checking to Roth IRA.\n$2,175.00",
      },
    },
    isTest: false,
    moveChecks: {},
  };
}

function expectCanonicalNextAction(audit) {
  expect(audit.parsed.structured.nextAction).toEqual({
    title: "Fund Roth IRA.",
    detail: "Send $2,175.00 from Checking to Roth IRA.",
    amount: "$2,175.00",
  });
  expect(audit.parsed.sections.nextAction).toBe(
    "Fund Roth IRA.\nSend $2,175.00 from Checking to Roth IRA.\n$2,175.00"
  );
}

describe("backup utilities", () => {
  beforeEach(() => {
    dbStore.clear();
    nativeExport.mockReset();
    encrypt.mockClear();
    decrypt.mockClear();
    isEncrypted.mockClear();
    global.FileReader = MockFileReader;
  });

  describe("mergeUniqueById", () => {
    it("merges two non-overlapping arrays", () => {
      const existing = [{ id: "a", name: "Alice" }];
      const incoming = [{ id: "b", name: "Bob" }];
      const result = mergeUniqueById(existing, incoming);
      expect(result).toHaveLength(2);
      expect(result.map(r => r.id)).toEqual(["a", "b"]);
    });

    it("keeps existing entries when IDs overlap", () => {
      const existing = [{ id: "1", name: "Original" }];
      const incoming = [{ id: "1", name: "Duplicate" }];
      const result = mergeUniqueById(existing, incoming);
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("Original");
    });
  });

  it("round-trips issuer relationship tiers through portable backup restore", async () => {
    const issuerBoosts = {
      bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" },
      us_bank: { program: "us_bank_smartly", tier: "balance_50k" },
    };
    dbStore.set("financial-config", { preferredName: "Taylor", issuerBoosts });

    const backup = await buildBackupPayload({ exportedAt: "2026-07-10T12:00:00.000Z" });
    dbStore.clear();
    await restoreBackupPayload(backup);

    expect(dbStore.get("financial-config")).toEqual(expect.objectContaining({ preferredName: "Taylor", issuerBoosts }));
  });

  it("round-trips separately persisted card incentives through backup restore", async () => {
    const incentives = [
      {
        id: "tracked-discover-match",
        definitionId: "incentive:discover-match",
        kind: "earnings_match",
        cardId: "card-discover",
        cardName: "Discover it Cash Back",
        issuer: "Discover",
        status: "tracking",
        createdAt: "2026-07-13T20:00:00.000Z",
        updatedAt: "2026-07-13T20:00:00.000Z",
      },
    ];
    dbStore.set("cw-card-incentives", incentives);

    const backup = await buildBackupPayload({ exportedAt: "2026-07-13T20:00:00.000Z" });
    expect(backup.data["cw-card-incentives"]).toEqual(incentives);

    dbStore.clear();
    await restoreBackupPayload(backup);
    expect(dbStore.get("cw-card-incentives")).toEqual(incentives);
  });

  describe("isSupportedBackupFile", () => {
    it("accepts encrypted and json backup files", () => {
      expect(isSupportedBackupFile({ name: "backup.enc", type: "application/octet-stream" })).toBe(true);
      expect(isSupportedBackupFile({ name: "backup.json", type: "application/json" })).toBe(true);
      expect(isSupportedBackupFile({ name: "backup", type: "text/plain" })).toBe(true);
    });

    it("rejects unrelated file types", () => {
      expect(isSupportedBackupFile({ name: "backup.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).toBe(false);
      expect(isSupportedBackupFile({ name: "photo.heic", type: "image/heic" })).toBe(false);
      expect(isSupportedBackupFile(null)).toBe(false);
    });
  });

  describe("inspectBackupReadinessPayload", () => {
    it("passes a readable Catalyst backup and reports reconnect-required Plaid metadata", () => {
      expect(
        inspectBackupReadinessPayload(
          {
            app: "Catalyst Cash",
            exportedAt: "2026-04-30T12:00:00.000Z",
            data: {
              "financial-config": { income: 1000 },
              "plaid-connections-sanitized": [{ id: "conn_1" }],
            },
          },
          { now: Date.parse("2026-04-30T15:00:00.000Z") }
        )
      ).toMatchObject({
        ready: true,
        exportedAt: "2026-04-30T12:00:00.000Z",
        ageMs: 3 * 60 * 60 * 1000,
        keyCount: 2,
        plaidReconnectCount: 1,
      });
    });

    it("fails readiness when a backup contains unsafe import keys", () => {
      expect(
        inspectBackupReadinessPayload({
          app: "Catalyst Cash",
          exportedAt: "2026-04-30T12:00:00.000Z",
          data: {
            "financial-config": { income: 1000 },
            "app-passcode": "1234",
          },
        })
      ).toMatchObject({
        ready: false,
        reason: "unsafe-keys",
        unsafeKeys: ["app-passcode"],
      });
    });
  });

  describe("exportBackup", () => {
    it("exports encrypted backup metadata without sensitive keys and with sanitized plaid metadata", async () => {
      const onboardingProfile = {
        version: 1,
        intents: ["escape_debt", "build_savings"],
        moneyFeeling: "treading_water",
        capturedAt: "2026-07-05T00:00:00.000Z",
        completedModules: ["debts", "safety"],
      };
      dbStore.set("financial-config", { income: 1000, onboardingProfile });
      dbStore.set("personal-rules", "be strict");
      dbStore.set("merchant-category-rules", [
        { id: "rule_1", pattern: "target", matchMode: "contains", category: "shopping", _categoryUserSet: true },
      ]);
      dbStore.set("merchant-category-map", { target: "shopping" });
      dbStore.set("categorization-quality-metrics", {
        version: 1,
        counts: { kept: 8, corrected: 1, unassigned: 1 },
        total: 10,
        hitRate: 0.8,
      });
      dbStore.set("api-key-openai", "secret");
      dbStore.set("household-id-protected", "protected");
      dbStore.set("household-last-sync-ts", 1234567890);
      dbStore.set("household-last-merge-report", { conflict: true });
      dbStore.set("household-last-conflict", { overwrittenKeys: ["financial-config"] });
      dbStore.set("plaid-connections", [
        {
          id: "conn_1",
          institutionName: "Chase",
          accessToken: "access-secret",
          accounts: [
            {
              plaidAccountId: "acct_1",
              name: "Checking",
              balance: 1250,
            },
          ],
        },
      ]);

      const result = await exportBackup("passphrase");

      expect(result.count).toBeGreaterThan(0);
      expect(result.filename).toMatch(/^CatalystCash_Backup_\d{4}-\d{2}-\d{2}\.enc$/);
      expect(result.plaidConnectionCount).toBe(1);
      expect(nativeExport).toHaveBeenCalledTimes(1);
      const [filename, payload, mimeType] = nativeExport.mock.calls[0];
      expect(filename).toBe(result.filename);
      expect(mimeType).toBe("application/octet-stream");
      const exportedEnvelope = JSON.parse(payload);
      const backup = JSON.parse(exportedEnvelope.encrypted);
      expect(backup.data["financial-config"]).toEqual({ income: 1000, onboardingProfile });
      expect(backup.data["personal-rules"]).toBe("be strict");
      expect(backup.data["merchant-category-rules"]).toEqual([
        expect.objectContaining({ id: "rule_1", pattern: "target", category: "shopping", _categoryUserSet: true }),
      ]);
      expect(backup.data["merchant-category-map"]).toEqual({ target: "shopping" });
      expect(backup.data["categorization-quality-metrics"]).toMatchObject({
        counts: { kept: 8, corrected: 1, unassigned: 1 },
        hitRate: 0.8,
      });
      expect(backup.data["api-key-openai"]).toBeUndefined();
      expect(backup.data["household-id-protected"]).toBeUndefined();
      expect(backup.data["household-last-sync-ts"]).toBeUndefined();
      expect(backup.data["household-last-merge-report"]).toBeUndefined();
      expect(backup.data["household-last-conflict"]).toBeUndefined();
      expect(backup.data["plaid-connections"]).toBeUndefined();
      expect(backup.data["plaid-connections-sanitized"]).toEqual([
        {
          id: "conn_1",
          institutionName: "Chase",
          institutionId: undefined,
          accounts: [
            {
              plaidAccountId: "acct_1",
              name: "Checking",
              officialName: undefined,
              type: undefined,
              subtype: undefined,
              mask: undefined,
              linkedCardId: null,
              linkedBankAccountId: null,
              linkedInvestmentId: null,
              balance: null,
            },
          ],
          lastSync: null,
          _needsReconnect: true,
        },
      ]);
      expect(dbStore.get(LAST_PORTABLE_BACKUP_TS_KEY)).toBeTypeOf("number");
      expect(dbStore.get(LAST_PORTABLE_BACKUP_KIND_KEY)).toBe("encrypted-export");
    });

    it("writes structured nextAction into encrypted portable backups", async () => {
      dbStore.set("current-audit", legacyAudit("current"));
      dbStore.set("audit-history", [legacyAudit("history")]);

      await exportBackup("passphrase");

      const [, payload] = nativeExport.mock.calls[0];
      const backup = JSON.parse(JSON.parse(payload).encrypted);
      expectCanonicalNextAction(backup.data["current-audit"]);
      expectCanonicalNextAction(backup.data["audit-history"][0]);
    });

    it("strips demo portfolio records and relinks imported renewals before backup export", async () => {
      dbStore.set("card-portfolio", [
        { id: "demo-everyday-momentum-card-1", institution: "Chase", name: "Chase Sapphire Preferred" },
        {
          id: "plaid_live_delta",
          institution: "American Express",
          name: "Delta SkyMiles Gold Business American Express Card",
          _plaidAccountId: "live_delta",
        },
      ]);
      dbStore.set("bank-accounts", [
        { id: "demo-chk-1", bank: "Chase", name: "Chase Total Checking", accountType: "checking" },
        { id: "bank_live_1", bank: "Ally", name: "Primary Checking", accountType: "checking" },
      ]);
      dbStore.set("renewals", [
        { id: "demo-everyday-momentum-ren-1", name: "Netflix", chargedTo: "Checking", chargedToId: "" },
        {
          id: "ren_1",
          name: "Google AI Pro",
          chargedTo: "Amex Delta SkyMiles Biz Gold",
          chargedToId: "stale-local-id",
          source: "Ally→Delta Biz Gold",
        },
        {
          id: "ren_bank_1",
          name: "Rent",
          chargedTo: "Checking",
          chargedToType: "checking",
        },
      ]);

      const backup = await buildBackupPayload({ personalRules: "keep live cards only" });

      expect(backup.data["card-portfolio"]).toEqual([
        expect.objectContaining({ id: "plaid_live_delta" }),
      ]);
      expect(backup.data["bank-accounts"]).toEqual([
        expect.objectContaining({ id: "bank_live_1" }),
      ]);
      expect(backup.data.renewals).toEqual([
        expect.objectContaining({
          id: "ren_1",
          chargedToType: "card",
          chargedToId: "plaid_live_delta",
          chargedTo: "Delta SkyMiles Gold Business",
        }),
        expect.objectContaining({
          id: "ren_bank_1",
          chargedToType: "bank",
          chargedToId: "bank_live_1",
          chargedTo: "Ally · Primary Checking",
        }),
      ]);
    });
  });

  describe("buildBackupPayload", () => {
    it("round-trips renewal Ledger relationships while raw transactions stay excluded", async () => {
      const relationships = {
        schemaVersion: 1, matcherVersion: 1, updatedAt: "2026-07-17T12:00:00Z",
        byRenewalId: {
          "renewal-cloud-plan": {
            renewalId: "renewal-cloud-plan", mode: "manual_only", futureMatchingApproved: false,
            merchantKeys: ["cloud_plan"], merchantEntityIds: [],
            cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-07-15", dayWindow: 3 },
            amountPolicy: { expectedCycleCents: 2000, behavior: "fixed", toleranceCents: 200 },
            anchors: [{ transactionId: "transaction-1", fingerprint: "txnfp1_opaque", state: "confirmed", origin: "manual", updatedAt: "2026-07-17T12:00:00Z" }],
            exclusions: [],
            priceReviewDismissals: [],
            provenance: "manual",
            createdAt: "2026-07-17T12:00:00Z", updatedAt: "2026-07-17T12:00:00Z",
          },
        },
      };
      dbStore.set("renewals", [{ id: "renewal-cloud-plan", name: "Cloud Plan", amount: 20, interval: 1, intervalUnit: "months" }]);
      dbStore.set("renewal-ledger-links-v1", relationships);
      dbStore.set("plaid-transactions", { data: [{ id: "transaction-1", merchantName: "Private", amount: 20 }] });
      const backup = await buildBackupPayload({ exportedAt: "2026-07-17T12:00:00Z" });
      expect(backup.data["renewal-ledger-links-v1"]).toEqual(relationships);
      expect(backup.data["plaid-transactions"]).toBeUndefined();
      dbStore.clear();
      await restoreBackupPayload(backup);
      expect(dbStore.get("renewal-ledger-links-v1")).toEqual(relationships);
      expect(dbStore.has("plaid-transactions")).toBe(false);
    });
    it("clears stale local relationships when a legacy backup restores renewals without the relationship key", async () => {
      dbStore.set("renewal-ledger-links-v1", {
        schemaVersion: 1, matcherVersion: 1, byRenewalId: { stale: {} }, updatedAt: "2026-01-01T00:00:00Z",
      });

      await restoreBackupPayload({
        app: "Catalyst Cash",
        version: "2.1.5",
        exportedAt: "2026-07-17T12:00:00Z",
        data: {
          renewals: [{ id: "renewal-restored", name: "Restored", amount: 10, interval: 1, intervalUnit: "months" }],
        },
      });

      expect(dbStore.get("renewal-ledger-links-v1")).toMatchObject({
        schemaVersion: 1,
        matcherVersion: 1,
        byRenewalId: {},
      });
    });

    it("round-trips renewal identity and spend history through portable backups", async () => {
      const renewal = {
        id: "renewal-cloud-plan",
        name: "Cloud Plan",
        amount: 20,
        interval: 1,
        intervalUnit: "months",
        startedAt: "2024-03-01",
        priceHistory: [
          { amount: 10, effectiveAt: "2024-03-01", source: "manual" },
          { amount: 20, effectiveAt: "2025-03-01", source: "manual" },
        ],
      };
      dbStore.set("renewals", [renewal]);

      const backup = await buildBackupPayload({ exportedAt: "2026-07-09T12:00:00.000Z" });
      expect(backup.data.renewals).toEqual([renewal]);

      dbStore.clear();
      await restoreBackupPayload(backup);

      expect(dbStore.get("renewals")).toEqual([renewal]);
    });

    it("round-trips local reward-rate overrides through portable backups", async () => {
      dbStore.set("card-portfolio", [
        { id: "card-1", institution: "Chase", name: "Chase Freedom Unlimited", rewardRateOverrides: { dining: 4.5 } },
      ]);

      const backup = await buildBackupPayload({ exportedAt: "2026-07-09T12:00:00.000Z" });

      expect(backup.data["card-portfolio"]).toEqual([
        expect.objectContaining({ id: "card-1", rewardRateOverrides: { dining: 4.5 } }),
      ]);

      dbStore.clear();
      await importBackup(
        {
          name: "CatalystCash_Backup_2026-07-09.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(dbStore.get("card-portfolio")).toEqual([
        expect.objectContaining({ id: "card-1", rewardRateOverrides: { dining: 4.5 } }),
      ]);
    });

    it("round-trips loyalty balances through portable backups", async () => {
      const programs = [
        {
          id: "loyalty-1",
          catalogId: "world-of-hyatt",
          name: "World of Hyatt",
          type: "hotel",
          balance: 24000,
          expirationMode: "fixed",
          expiresAt: "2027-02-10",
          status: "active",
        },
      ];
      dbStore.set("loyalty-programs", programs);

      const backup = await buildBackupPayload({ exportedAt: "2026-07-09T12:00:00.000Z" });
      expect(backup.data["loyalty-programs"]).toEqual(programs);

      dbStore.clear();
      await restoreBackupPayload(backup);
      expect(dbStore.get("loyalty-programs")).toEqual(programs);
    });

    it("reuses the shared backup payload builder and excludes transient QA flags", async () => {
      dbStore.set("financial-config", { income: 1000 });
      dbStore.set("full-profile-qa-seed-active", true);
      dbStore.set("personal-rules", "stay conservative");

      const backup = await buildBackupPayload({ personalRules: "unused fallback" });

      expect(backup.data["financial-config"]).toEqual({ income: 1000 });
      expect(backup.data["personal-rules"]).toBe("stay conservative");
      expect(backup.data["full-profile-qa-seed-active"]).toBeUndefined();
    });

    it("removes demo audit state and restores the pre-demo financial snapshot from backup payloads", async () => {
      dbStore.set("financial-config", {
        preferredName: "Demo User",
        isDemoConfig: true,
        _demoStage: "wealth_builder",
        _preDemoSnapshot: {
          preferredName: "Maya",
          paycheckStandard: 2400,
          isDemoConfig: true,
          _demoStage: "stale",
        },
      });
      dbStore.set("current-audit", { ...legacyAudit("demo-current"), isTest: true });
      dbStore.set("audit-history", [
        { ...legacyAudit("demo-history"), isDemoHistory: true },
        legacyAudit("real-history"),
      ]);

      const backup = await buildBackupPayload();

      expect(backup.data["financial-config"]).toEqual({ preferredName: "Maya", paycheckStandard: 2400 });
      expect(backup.data["current-audit"].ts).toBe("real-history");
      expect(backup.data["audit-history"]).toHaveLength(1);
      expect(backup.data["audit-history"][0].ts).toBe("real-history");
    });

    it("persists structured nextAction as canonical fields in current audit and history payloads", async () => {
      dbStore.set("current-audit", legacyAudit("current"));
      dbStore.set("audit-history", [legacyAudit("history")]);

      const backup = await buildBackupPayload();

      expectCanonicalNextAction(backup.data["current-audit"]);
      expectCanonicalNextAction(backup.data["audit-history"][0]);
    });

    it("bounds audit history in backup payloads to the 500-entry retention cap", async () => {
      dbStore.set(
        "audit-history",
        Array.from({ length: AUDIT_HISTORY_RETENTION_LIMIT + 3 }, (_, index) => legacyAudit(`backup-${index}`))
      );

      const backup = await buildBackupPayload();

      expect(backup.data["audit-history"]).toHaveLength(AUDIT_HISTORY_RETENTION_LIMIT);
      expect(backup.data["audit-history"][499].ts).toBe("backup-499");
    });

    it("normalizes legacy paycheck budget buckets before export", async () => {
      dbStore.set("budget-lines-v2", [
        { id: "line_fixed", name: "Rent", amount: 900, bucket: "fixed", icon: "🏠" },
        { id: "line_flex", name: "Dining", amount: 120, bucket: "flex", icon: "🍔" },
      ]);

      const backup = await buildBackupPayload();

      expect(backup.data["budget-lines-v2"]).toEqual([
        expect.objectContaining({ id: "line_fixed", bucket: "bills" }),
        expect.objectContaining({ id: "line_flex", bucket: "needs", needsReview: true }),
      ]);
    });

    it("does not export or restore local backup snapshot history", async () => {
      const localHistory = [
        {
          savedAt: "2026-05-08T12:00:00.000Z",
          payload: { data: { "personal-rules": "local" } },
        },
      ];
      dbStore.set("backup-snapshot-history", localHistory);
      dbStore.set("personal-rules", "current");

      const backup = await buildBackupPayload();

      expect(backup.data["backup-snapshot-history"]).toBeUndefined();

      await restoreBackupPayload({
        app: "Catalyst Cash",
        version: "2.0.0",
        exportedAt: "2026-05-08T13:00:00.000Z",
        data: {
          "backup-snapshot-history": [
            {
              savedAt: "2026-05-08T13:00:00.000Z",
              payload: { data: { "personal-rules": "incoming nested snapshot" } },
            },
          ],
          "personal-rules": "restored",
        },
      });

      expect(dbStore.get("personal-rules")).toBe("restored");
      expect(dbStore.get("backup-snapshot-history")).toEqual(localHistory);
    });

    it("round-trips net worth snapshots through the generic backup data sweep", async () => {
      const snapshots = [
        {
          ts: "2026-06-15T10:00:00.000Z",
          date: "2026-06-15",
          netWorth: 42500,
          assets: 52000,
          debts: 9500,
          cash: 2000,
          investments: 50000,
          source: "audit",
        },
      ];
      dbStore.set("networth-snapshots", snapshots);

      const backup = await buildBackupPayload();

      expect(backup.data["networth-snapshots"]).toEqual(snapshots);

      dbStore.clear();
      await restoreBackupPayload({
        app: "Catalyst Cash",
        version: "2.0.0",
        exportedAt: "2026-06-15T13:00:00.000Z",
        data: {
          "networth-snapshots": snapshots,
        },
      });

      expect(dbStore.get("networth-snapshots")).toEqual(snapshots);
    });

    it("hydrates legacy flattened-only records when restoring backup payloads", async () => {
      await restoreBackupPayload({
        app: "Catalyst Cash",
        version: "2.0.0",
        exportedAt: "2026-05-18T12:00:00.000Z",
        data: {
          "current-audit": legacyAudit("current"),
          "audit-history": [legacyAudit("history")],
        },
      });

      expectCanonicalNextAction(dbStore.get("current-audit"));
      expectCanonicalNextAction(dbStore.get("audit-history")[0]);
    });

    it("restores backup renewals even when this device has matching deleted-renewal tombstones", async () => {
      dbStore.set("deleted-renewal-keys-v1", [
        "merchant:google ai pro|amount:2000",
        "merchant:google ai pro|amount:2000|cadence:1:months",
      ]);

      await restoreBackupPayload({
        app: "Catalyst Cash",
        version: "2.0.0",
        exportedAt: "2026-05-18T12:00:00.000Z",
        data: {
          renewals: [
            {
              id: "tracked-google-ai-pro",
              name: "Google AI Pro",
              amount: 20,
              interval: 1,
              intervalUnit: "months",
              nextDue: "2026-06-22",
            },
            {
              id: "icloud-plus",
              name: "iCloud+",
              amount: 2.99,
              interval: 1,
              intervalUnit: "months",
              nextDue: "2026-06-10",
            },
          ],
        },
      });

      expect(dbStore.get("renewals").map((renewal) => renewal.id)).toEqual([
        "tracked-google-ai-pro",
        "icloud-plus",
      ]);
      expect(dbStore.get("deleted-renewal-keys-v1")).toEqual([]);
    });

    it("bounds restored audit history payloads to the 500-entry retention cap", async () => {
      await restoreBackupPayload({
        app: "Catalyst Cash",
        version: "2.0.0",
        exportedAt: "2026-05-18T12:00:00.000Z",
        data: {
          "audit-history": Array.from({ length: AUDIT_HISTORY_RETENTION_LIMIT + 4 }, (_, index) => legacyAudit(`restore-${index}`)),
        },
      });

      expect(dbStore.get("audit-history")).toHaveLength(AUDIT_HISTORY_RETENTION_LIMIT);
      expect(dbStore.get("audit-history")[499].ts).toBe("restore-499");
    });

    it("does not export disconnected Plaid portfolio rows or reconnect metadata", async () => {
      dbStore.set("plaid-disconnected-item-ids", ["conn_deleted"]);
      dbStore.set("plaid-connections", [
        { id: "conn_deleted", institutionName: "Old Bank", accounts: [] },
        { id: "conn_live", institutionName: "Live Bank", accounts: [] },
      ]);
      dbStore.set("card-portfolio", [
        { id: "plaid_deleted_card", name: "Deleted Card", _plaidConnectionId: "conn_deleted" },
        {
          id: "manual_kept_card",
          name: "Kept Card",
          _plaidManualFallback: true,
          _plaidDetachedReason: "user_keep_manual",
        },
        { id: "manual_card", name: "Manual Card" },
      ]);
      dbStore.set("bank-accounts", [
        { id: "plaid_deleted_bank", name: "Deleted Checking", _plaidConnectionId: "conn_deleted" },
        { id: "manual_bank", name: "Manual Checking" },
      ]);
      dbStore.set("cw-signup-bonuses", [
        { id: "deleted-bonus", cardId: "plaid_deleted_card", rewardAmount: 90000, spendRequired: 3000 },
        { id: "kept-bonus", cardId: "manual_kept_card", rewardAmount: 60000, spendRequired: 4000 },
      ]);
      dbStore.set("cw-signup-bonus-progress-cache", {
        "deleted-bonus": { bonusId: "deleted-bonus", cardId: "plaid_deleted_card", trackedSpend: 200 },
        "kept-bonus": { bonusId: "kept-bonus", cardId: "manual_kept_card", trackedSpend: 100 },
      });

      const backup = await buildBackupPayload();

      expect(backup.data["card-portfolio"]).toEqual([
        expect.objectContaining({ id: "manual_kept_card" }),
        expect.objectContaining({ id: "manual_card" }),
      ]);
      expect(backup.data["bank-accounts"]).toEqual([
        expect.objectContaining({ id: "manual_bank" }),
      ]);
      expect(backup.data["plaid-connections-sanitized"]).toEqual([
        expect.objectContaining({ id: "conn_live" }),
      ]);
      expect(backup.data["cw-signup-bonuses"]).toEqual([
        expect.objectContaining({ id: "kept-bonus" }),
      ]);
      expect(Object.keys(backup.data["cw-signup-bonus-progress-cache"])).toEqual(["kept-bonus"]);
    });
  });

  describe("auto-backup policy", () => {
    it("limits daily backups to once per local calendar day", () => {
      const march26Morning = new Date(2026, 2, 26, 8, 0, 0).getTime();
      const march26Evening = new Date(2026, 2, 26, 20, 0, 0).getTime();
      const march27Morning = new Date(2026, 2, 27, 8, 0, 0).getTime();

      expect(shouldRunAutoBackup("daily", march26Morning, march26Evening)).toBe(false);
      expect(shouldRunAutoBackup("daily", march26Morning, march27Morning)).toBe(true);
    });

    it("blocks cloud backup when QA seed records coexist with linked banks", async () => {
      dbStore.set("card-portfolio", FULL_PROFILE_QA_CARDS);
      dbStore.set("bank-accounts", FULL_PROFILE_QA_BANKS);
      dbStore.set("renewals", FULL_PROFILE_QA_RENEWALS);
      dbStore.set("plaid-connections", [{ id: "conn_1", institutionName: "Chase", accounts: [] }]);

      await expect(getCloudBackupBlockReason()).resolves.toMatch(/seeded QA data/i);
    });

    it("detects a simultaneous collapse of active expenses and financial settings", () => {
      const previousBackup = {
        data: {
          renewals: [
            { id: "one", amount: 10 },
            { id: "two", amount: 20 },
          ],
          "financial-config": {
            paycheckStandard: 2_000,
            emergencyFloor: 1_000,
            savingsGoals: [{ id: "goal" }],
          },
        },
      };
      const nextBackup = {
        data: {
          renewals: [{ id: "cancelled", amount: 5, status: "cancelled" }],
          "financial-config": {
            paycheckStandard: 0,
            emergencyFloor: 0,
            savingsGoals: [],
          },
        },
      };

      expect(detectDestructiveBackupRegression(previousBackup, nextBackup)).toEqual({
        suspicious: true,
        collapsedSections: ["active expenses", "financial settings"],
      });
    });

    it("allows a single intentionally cleared section", () => {
      const previousBackup = {
        data: {
          renewals: [{ id: "one" }, { id: "two" }],
          "financial-config": { paycheckStandard: 2_000, emergencyFloor: 1_000 },
        },
      };
      const nextBackup = {
        data: {
          renewals: [],
          "financial-config": { paycheckStandard: 2_000, emergencyFloor: 1_000 },
        },
      };

      expect(detectDestructiveBackupRegression(previousBackup, nextBackup)).toEqual({
        suspicious: false,
        collapsedSections: ["active expenses"],
      });
    });

    it("preserves the prior snapshot when automatic backup sees a destructive collapse", async () => {
      const previousPayload = {
        app: "Catalyst Cash",
        version: "2.1.4",
        exportedAt: "2026-07-15T12:00:00.000Z",
        data: {
          renewals: [{ id: "one" }, { id: "two" }],
          "financial-config": { paycheckStandard: 2_000, emergencyFloor: 1_000 },
        },
      };
      const previousHistory = [{
        savedAt: "2026-07-15T12:00:00.000Z",
        version: "2.1.4",
        keyCount: 2,
        payload: previousPayload,
      }];
      dbStore.set("backup-snapshot-history", previousHistory);
      dbStore.set("renewals", [{ id: "cancelled", status: "cancelled" }]);
      dbStore.set("financial-config", { paycheckStandard: 0, emergencyFloor: 0 });
      const upload = vi.fn(async () => true);

      await expect(performCloudBackup({ upload, passphrase: "passphrase", force: true }))
        .resolves.toMatchObject({ success: false, skipped: true, reason: expect.stringMatching(/disappeared together/i) });

      expect(upload).not.toHaveBeenCalled();
      expect(dbStore.get("backup-snapshot-history")).toBe(previousHistory);
    });

    it("uploads and snapshots structured nextAction in cloud backup payloads", async () => {
      dbStore.set("current-audit", legacyAudit("current"));
      dbStore.set("audit-history", [legacyAudit("history")]);
      const upload = vi.fn(async () => true);

      await expect(
        performCloudBackup({
          upload,
          passphrase: "passphrase",
          personalRules: "stay conservative",
          force: true,
        })
      ).resolves.toMatchObject({ success: true });

      const [uploadedBackup] = upload.mock.calls[0];
      expectCanonicalNextAction(uploadedBackup.data["current-audit"]);
      expectCanonicalNextAction(uploadedBackup.data["audit-history"][0]);

      const snapshotPayload = await getBackupSnapshotPayload(0);
      expectCanonicalNextAction(snapshotPayload.data["current-audit"]);
    });
  });

  describe("importBackup", () => {
    it("rejects unsupported backup files early", async () => {
      await expect(importBackup({ name: "backup.heic", type: "image/heic" }, vi.fn())).rejects.toThrow(
        "Unsupported backup file. Choose a Catalyst Cash .enc or .json backup."
      );
    });

    it("rejects oversized backup files before reading them", async () => {
      const readSpy = vi.spyOn(MockFileReader.prototype, "readAsText");

      await expect(importBackup({
        name: "CatalystCash_Backup_2026-03-15.json",
        type: "application/json",
        size: 17 * 1024 * 1024,
        __text: "{}",
      }, vi.fn())).rejects.toThrow("Backup file is too large to import.");

      expect(readSpy).not.toHaveBeenCalled();
      readSpy.mockRestore();
    });

    it("restores safe keys and merges sanitized plaid metadata as reconnect-required", async () => {
      dbStore.set("plaid-connections", [
        { id: "existing", institutionName: "Existing Bank", accounts: [] },
      ]);
      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-03-15T15:00:00.000Z",
        data: {
          "financial-config": {
            budget: 500,
            onboardingProfile: {
              version: 1,
              intents: ["maximize_rewards"],
              moneyFeeling: "optimizing",
              capturedAt: "2026-07-05T00:00:00.000Z",
              completedModules: ["cards"],
            },
          },
          "merchant-category-rules": [
            { id: "rule_1", pattern: "target", matchMode: "contains", category: "shopping", _categoryUserSet: true },
          ],
          "merchant-category-map": { target: "shopping" },
          "categorization-quality-metrics": {
            version: 1,
            counts: { kept: 8, corrected: 1, unassigned: 1 },
            total: 10,
            hitRate: 0.8,
          },
          "household-id-protected": "should-not-import",
          "plaid-connections-sanitized": [
            { id: "existing", institutionName: "Existing Bank", accounts: [] },
            { id: "restored", institutionName: "Ally", accounts: [] },
          ],
        },
      };

      const result = await importBackup(
        {
          name: "CatalystCash_Backup_2026-03-15.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(result).toEqual({
        count: 5,
        exportedAt: "2026-03-15T15:00:00.000Z",
        plaidReconnectCount: 1,
      });
      expect(dbStore.get("financial-config")).toEqual(
        expect.objectContaining({
          budget: 500,
          onboardingProfile: expect.objectContaining({ intents: ["maximize_rewards"], moneyFeeling: "optimizing" }),
        })
      );
      expect(dbStore.get("merchant-category-rules")).toEqual([
        expect.objectContaining({ id: "rule_1", pattern: "target", category: "shopping", _categoryUserSet: true }),
      ]);
      expect(dbStore.get("merchant-category-map")).toEqual({ target: "shopping" });
      expect(dbStore.get("categorization-quality-metrics")).toMatchObject({
        counts: { kept: 8, corrected: 1, unassigned: 1 },
        hitRate: 0.8,
      });
      expect(dbStore.get("household-id-protected")).toBeUndefined();
      expect(dbStore.get("plaid-connections")).toEqual([
        { id: "existing", institutionName: "Existing Bank", accounts: [] },
        { id: "restored", institutionName: "Ally", accounts: [], _needsReconnect: true },
      ]);
      expect(dbStore.get("plaid-connections-sanitized")).toBeUndefined();
    });

    it("does not restore Plaid records or reconnect placeholders for disconnected item IDs", async () => {
      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-03-15T15:00:00.000Z",
        data: {
          "plaid-disconnected-item-ids": ["conn_deleted"],
          "card-portfolio": [
            { id: "plaid_deleted_card", name: "Deleted Card", _plaidConnectionId: "conn_deleted" },
            {
              id: "manual_kept_card",
              name: "Kept Card",
              _plaidManualFallback: true,
              _plaidDetachedReason: "user_keep_manual",
            },
            { id: "manual_card", name: "Manual Card" },
          ],
          "bank-accounts": [
            { id: "plaid_deleted_bank", name: "Deleted Checking", _plaidConnectionId: "conn_deleted" },
            { id: "manual_bank", name: "Manual Checking" },
          ],
          "cw-signup-bonuses": [
            { id: "deleted-bonus", cardId: "plaid_deleted_card", rewardAmount: 90000, spendRequired: 3000 },
            { id: "manual-bonus", cardId: "manual_card", rewardAmount: 60000, spendRequired: 4000 },
          ],
          "cw-signup-bonus-progress-cache": {
            "deleted-bonus": { bonusId: "deleted-bonus", cardId: "plaid_deleted_card", trackedSpend: 200 },
            "manual-bonus": { bonusId: "manual-bonus", cardId: "manual_card", trackedSpend: 100 },
          },
          "plaid-connections-sanitized": [
            { id: "conn_deleted", institutionName: "Deleted Bank", accounts: [] },
            { id: "conn_live", institutionName: "Live Bank", accounts: [] },
          ],
        },
      };

      const result = await importBackup(
        {
          name: "CatalystCash_Backup_2026-03-15.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(result.plaidReconnectCount).toBe(1);
      expect(dbStore.get("plaid-connections")).toEqual([
        expect.objectContaining({ id: "conn_live", _needsReconnect: true }),
      ]);
      expect(dbStore.get("card-portfolio")).toEqual([
        expect.objectContaining({ id: "manual_kept_card" }),
        expect.objectContaining({ id: "manual_card" }),
      ]);
      expect(dbStore.get("bank-accounts")).toEqual([
        expect.objectContaining({ id: "manual_bank" }),
      ]);
      expect(dbStore.get("cw-signup-bonuses")).toEqual([
        expect.objectContaining({ id: "manual-bonus" }),
      ]);
      expect(Object.keys(dbStore.get("cw-signup-bonus-progress-cache"))).toEqual(["manual-bonus"]);
    });

    it("does not restore ignored Plaid accounts from sanitized iCloud metadata", async () => {
      dbStore.set("plaid-ignored-accounts", [
        {
          plaidAccountId: "old_quicksilver",
          institutionId: "ins_128026",
          institutionName: "capital one",
          type: "credit",
          subtype: "credit card",
          mask: "2742",
          name: "quicksilver",
          deletedAt: "2026-05-02T20:00:00.000Z",
        },
      ]);

      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-03-15T15:00:00.000Z",
        data: {
          "plaid-ignored-accounts": dbStore.get("plaid-ignored-accounts"),
          "plaid-connections-sanitized": [
            {
              id: "restored_capital_one",
              institutionName: "Capital One",
              institutionId: "ins_128026",
              accounts: [
                {
                  plaidAccountId: "new_quicksilver",
                  name: "Quicksilver",
                  type: "credit",
                  subtype: "credit card",
                  mask: "2742",
                },
                {
                  plaidAccountId: "savor",
                  name: "Savor",
                  type: "credit",
                  subtype: "credit card",
                  mask: "9999",
                },
              ],
            },
          ],
        },
      };

      const result = await importBackup(
        {
          name: "CatalystCash_Backup_2026-03-15.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(result.plaidReconnectCount).toBe(1);
      expect(dbStore.get("plaid-connections")[0].accounts.map((account) => account.plaidAccountId)).toEqual(["savor"]);
      expect(dbStore.get("card-portfolio").map((card) => card._plaidAccountId)).toEqual(["savor"]);
    });

    it("preserves the local auto backup interval during import while ignoring the backup setting", async () => {
      dbStore.set("auto-backup-interval", "monthly");
      dbStore.set(LAST_CLOUD_BACKUP_TS_KEY, 123456789);
      dbStore.set(LAST_PORTABLE_BACKUP_TS_KEY, 123456789);
      dbStore.set(LAST_PORTABLE_BACKUP_KIND_KEY, "icloud");
      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-03-15T15:00:00.000Z",
        data: {
          "financial-config": { budget: 500 },
          "auto-backup-interval": "daily",
          [LAST_CLOUD_BACKUP_TS_KEY]: 999999999,
        },
      };

      await importBackup(
        {
          name: "CatalystCash_Backup_2026-03-15.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(dbStore.get("financial-config")).toEqual(
        expect.objectContaining({ budget: 500 })
      );
      expect(dbStore.get("auto-backup-interval")).toBe("monthly");
      expect(dbStore.get(LAST_CLOUD_BACKUP_TS_KEY)).toBeUndefined();
      expect(dbStore.get(LAST_PORTABLE_BACKUP_TS_KEY)).toBeUndefined();
      expect(dbStore.get(LAST_PORTABLE_BACKUP_KIND_KEY)).toBeUndefined();
    });

    it("normalizes legacy paycheck budget buckets during restore without changing the storage key", async () => {
      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-04-16T15:00:00.000Z",
        data: {
          "budget-lines-v2": [
            { id: "line_fixed", name: "Rent", amount: 900, bucket: "fixed", icon: "🏠" },
            { id: "line_flex", name: "Dining Out", amount: 120, bucket: "flex", icon: "🍔" },
            { id: "line_invest", name: "Emergency Fund", amount: 250, bucket: "invest", icon: "🎯" },
          ],
        },
      };

      await importBackup(
        {
          name: "CatalystCash_Backup_2026-04-16.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(dbStore.get("budget-lines-v2")).toEqual([
        expect.objectContaining({ id: "line_fixed", bucket: "bills" }),
        expect.objectContaining({ id: "line_flex", bucket: "needs", needsReview: true }),
        expect.objectContaining({ id: "line_invest", bucket: "savings" }),
      ]);
    });

    it("creates reconnect-ready placeholder accounts from sanitized plaid metadata", async () => {
      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-03-26T15:00:00.000Z",
        data: {
          renewals: [
            {
              id: "ren_bank_1",
              name: "Acura Payment",
              chargedTo: "Savings",
              chargedToType: "savings",
              source: "Ally Savings",
            },
          ],
          "plaid-connections-sanitized": [
            {
              id: "restored_ally",
              institutionName: "Ally",
              accounts: [
                {
                  plaidAccountId: "ally_savings",
                  name: "Online Savings",
                  officialName: "Ally Online Savings",
                  type: "depository",
                  subtype: "savings",
                },
              ],
            },
          ],
        },
      };

      await importBackup(
        {
          name: "CatalystCash_CloudSync.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(dbStore.get("bank-accounts")).toEqual([
        expect.objectContaining({
          id: "plaid_ally_savings",
          bank: "Ally",
          name: "Ally Online Savings",
          accountType: "savings",
          _plaidConnectionId: "restored_ally",
          _plaidManualFallback: true,
        }),
      ]);
      expect(dbStore.get("renewals")).toEqual([
        expect.objectContaining({
          chargedToType: "bank",
          chargedToId: "plaid_ally_savings",
          chargedTo: "Ally · Ally Online Savings",
        }),
      ]);
    });

    it("does not duplicate placeholder accounts when the same sanitized plaid backup is restored twice", async () => {
      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-03-26T15:00:00.000Z",
        data: {
          "plaid-connections-sanitized": [
            {
              id: "restored_ally",
              institutionName: "Ally",
              accounts: [
                {
                  plaidAccountId: "ally_savings",
                  name: "Online Savings",
                  officialName: "Ally Online Savings",
                  type: "depository",
                  subtype: "savings",
                },
              ],
            },
          ],
        },
      };

      const file = {
        name: "CatalystCash_CloudSync.json",
        type: "application/json",
        __text: JSON.stringify(backup),
      };

      await importBackup(file, vi.fn());
      await importBackup(file, vi.fn());

      expect(dbStore.get("plaid-connections")).toEqual([
        expect.objectContaining({
          id: "restored_ally",
          _needsReconnect: true,
        }),
      ]);
      expect(dbStore.get("bank-accounts")).toEqual([
        expect.objectContaining({
          id: "plaid_ally_savings",
          _plaidConnectionId: "restored_ally",
        }),
      ]);
    });

    it("sanitizes legacy demo portfolio payloads during restore", async () => {
      const backup = {
        app: "Catalyst Cash",
        exportedAt: "2026-03-26T15:00:00.000Z",
        data: {
          "card-portfolio": [
            { id: "demo-everyday-momentum-card-1", institution: "Chase", name: "Chase Sapphire Preferred" },
            {
              id: "plaid_live_delta",
              institution: "American Express",
              name: "Delta SkyMiles Gold Business American Express Card",
              _plaidAccountId: "live_delta",
            },
          ],
          "bank-accounts": [
            { id: "demo-chk-1", bank: "Chase", name: "Chase Total Checking", accountType: "checking" },
            { id: "bank_live_1", bank: "Ally", name: "Primary Checking", accountType: "checking" },
          ],
          "renewals": [
            {
              id: "ren_1",
              name: "Google AI Pro",
              chargedTo: "Amex Delta SkyMiles Biz Gold",
              chargedToId: "stale-local-id",
              source: "Ally→Delta Biz Gold",
            },
            {
              id: "ren_bank_1",
              name: "Rent",
              chargedTo: "Checking",
              chargedToType: "checking",
            },
          ],
        },
      };

      await importBackup(
        {
          name: "CatalystCash_CloudSync.json",
          type: "application/json",
          __text: JSON.stringify(backup),
        },
        vi.fn()
      );

      expect(dbStore.get("card-portfolio")).toEqual([
        expect.objectContaining({ id: "plaid_live_delta" }),
      ]);
      expect(dbStore.get("bank-accounts")).toEqual([
        expect.objectContaining({ id: "bank_live_1" }),
      ]);
      expect(dbStore.get("renewals")).toEqual([
        expect.objectContaining({
          id: "ren_1",
          chargedToType: "card",
          chargedToId: "plaid_live_delta",
          chargedTo: "Delta SkyMiles Gold Business",
        }),
        expect.objectContaining({
          id: "ren_bank_1",
          chargedToType: "bank",
          chargedToId: "bank_live_1",
          chargedTo: "Ally · Primary Checking",
        }),
      ]);
    });

    it("decrypts encrypted backups before importing", async () => {
      decrypt.mockResolvedValueOnce(
        JSON.stringify({
          app: "Catalyst Cash",
          exportedAt: "2026-03-15T15:00:00.000Z",
          data: {
            "financial-config": { restored: true },
          },
        })
      );

      const result = await importBackup(
        {
          name: "CatalystCash_Backup_2026-03-15.enc",
          type: "application/octet-stream",
          __text: JSON.stringify({ __encrypted: true, ciphertext: "abc" }),
        },
        async () => "passphrase"
      );

      expect(result.count).toBe(1);
      expect(decrypt).toHaveBeenCalledTimes(1);
      expect(dbStore.get("financial-config")).toEqual(
        expect.objectContaining({ restored: true })
      );
    });
  });

  describe("sanitizeBackupPortfolioData", () => {
    it("removes demo records even before persistence", () => {
      const result = sanitizeBackupPortfolioData({
        cards: [{ id: "demo-everyday-momentum-card-1" }, { id: "live-card-1", annualFee: 95 }],
        bankAccounts: [{ id: "demo-chk-1" }, { id: "bank-1" }],
        renewals: [
          { id: "demo-everyday-momentum-ren-1", chargedTo: "Checking" },
          {
            id: "ren-1",
            chargedTo: "Checking",
            startedAt: "2024-03-01",
            priceHistory: [{ amount: 10, effectiveAt: "2024-03-01", source: "manual" }],
          },
        ],
      });

      expect(result.cards).toEqual([{
        id: "live-card-1", annualFee: 95, annualFeeSource: "legacy_unknown",
        annualFeeCurrencyCode: null, annualFeeRecordBinding: null,
      }]);
      expect(result.bankAccounts).toEqual([{ id: "bank-1" }]);
      expect(result.renewals).toEqual([{
        id: "ren-1",
        chargedTo: "Checking",
        chargedToType: "checking",
        startedAt: "2024-03-01",
        priceHistory: [{ amount: 10, effectiveAt: "2024-03-01", source: "manual" }],
      }]);
    });
  });
});
