import { describe, expect, it, vi } from "vitest";
import type { CatalystCashConfig } from "../../../types/index.js";
import { appendOtherAssetToConfig, appendSavingsGoalToConfig } from "../../portfolio/addTrackedEntity.js";
import { getOtherAssetSourceId } from "../../assetSourceIds.js";

import {
  buildAuditSubmitFormState,
  buildOtherAssetAuditItems,
  buildSavingsGoalAuditItems,
  buildLiveDebtBalanceLookup,
  buildAuditCashAccountSnapshot,
  buildCashAccountMeta,
  buildInvestmentAuditFields,
  buildInvestmentAuditSources,
  buildResolvedInvestmentSnapshot,
  getInvestmentAuditSourceDisplayLabel,
  filterCashAccountMeta,
  getEffectiveDebtTotal,
  getEffectiveCashAccountTotal,
  getEffectiveInvestmentFieldValue,
  splitInvestmentAuditSources,
  splitInvestmentAuditFields,
  type InputFormState,
  type InvestmentAuditField,
} from "./model";

function createForm(overrides: Partial<InputFormState> = {}): InputFormState {
  return {
    date: "2026-04-16",
    time: "09:30",
    checking: "",
    savings: "",
    roth: "",
    brokerage: "",
    k401Balance: "",
    pendingCharges: [],
    habitCount: 0,
    debts: [],
    notes: "",
    autoPaycheckAdd: false,
    paycheckAddOverride: "",
    ...overrides,
  };
}

describe("input form model helpers", () => {
  it("buildCashAccountMeta groups matching accounts and prefers live plaid amounts", () => {
    const meta = buildCashAccountMeta(
      [
        {
          id: "checking-1",
          accountType: "checking",
          bank: "Chase",
          name: "Total Checking",
          balance: 400,
          _plaidAvailable: 550,
        },
        {
          id: "checking-2",
          accountType: "checking",
          bank: "Fidelity",
          name: "Cash Management",
          _plaidBalance: 1200,
        },
        {
          id: "savings-1",
          accountType: "savings",
          bank: "Marcus",
          name: "High Yield",
          balance: 3000,
        },
      ] as any[],
      "checking",
      "Checking"
    );

    expect(meta.count).toBe(2);
    expect(meta.label).toBe("Checking (2)");
    expect(meta.total).toBe(1750);
    expect(meta.accounts).toEqual([
      expect.objectContaining({
        id: "checking-1",
        amount: 550,
        displayLabel: "Chase · Total Checking",
      }),
      expect.objectContaining({
        id: "checking-2",
        amount: 1200,
        displayLabel: "Fidelity · Cash Management",
      }),
    ]);
  });

  it("filterCashAccountMeta removes deleted accounts and updates the aggregate label", () => {
    const meta = buildCashAccountMeta(
      [
        {
          id: "checking-1",
          accountType: "checking",
          bank: "Chase",
          name: "Total Checking",
          balance: 500,
        },
        {
          id: "checking-2",
          accountType: "checking",
          bank: "SoFi",
          name: "Everyday",
          balance: 700,
        },
      ] as any[],
      "checking",
      "Checking"
    );

    const filtered = filterCashAccountMeta(meta, "Checking", { "checking-2": true });

    expect(filtered.count).toBe(1);
    expect(filtered.label).toBe("Total Checking");
    expect(filtered.total).toBe(500);
    expect(filtered.accounts.map((account) => account.id)).toEqual(["checking-1"]);
  });

  it("getEffectiveCashAccountTotal applies per-account overrides without losing untouched balances", () => {
    const meta = buildCashAccountMeta(
      [
        {
          id: "checking-1",
          accountType: "checking",
          bank: "Chase",
          name: "Total Checking",
          balance: 500,
        },
        {
          id: "checking-2",
          accountType: "checking",
          bank: "SoFi",
          name: "Everyday",
          balance: 700,
        },
      ] as any[],
      "checking",
      "Checking"
    );

    expect(getEffectiveCashAccountTotal(meta, { "checking-2": "950" })).toBe(1450);
  });

  it("getEffectiveInvestmentFieldValue prefers auto values unless the field is overridden", () => {
    const baseField: InvestmentAuditField = {
      key: "brokerage",
      label: "Brokerage",
      enabled: true,
      accent: "#10B981",
      autoValue: 4200,
      formValue: "1200",
      override: false,
    };
    const form = createForm({ brokerage: "1200" });

    expect(getEffectiveInvestmentFieldValue(baseField, form)).toBe(4200);
    expect(getEffectiveInvestmentFieldValue({ ...baseField, override: true }, form)).toBe(1200);
    expect(getEffectiveInvestmentFieldValue({ ...baseField, autoValue: 0 }, form)).toBe(1200);
  });

  it("buildLiveDebtBalanceLookup indexes plaid balances by card id", () => {
    const lookup = buildLiveDebtBalanceLookup([
      { cardId: "card-1", name: "Visa", balance: 250 },
      { cardId: "card-2", name: "Amex", balance: "410.55" },
      { cardId: "", name: "Ignored", balance: 999 },
    ]);

    expect(Array.from(lookup.entries())).toEqual([
      ["card-1", 250],
      ["card-2", 410.55],
    ]);
  });

  it("getEffectiveDebtTotal uses live balances unless a debt row is manually overridden", () => {
    const liveLookup = buildLiveDebtBalanceLookup([
      { cardId: "card-1", name: "Visa", balance: 250 },
      { cardId: "card-2", name: "Amex", balance: 410.55 },
    ]);

    const total = getEffectiveDebtTotal(
      [
        { cardId: "card-1", name: "Visa", balance: "900" },
        { cardId: "card-2", name: "Amex", balance: "500" },
        { cardId: "", name: "Manual", balance: "80" },
      ],
      liveLookup,
      { "card-2": true }
    );

    expect(total).toBe(830);
  });

  it("buildResolvedInvestmentSnapshot keeps only visible resolved balances", () => {
    const visibleInvestmentFields: InvestmentAuditField[] = [
      {
        key: "roth",
        label: "Roth IRA",
        enabled: true,
        accent: "#8B5CF6",
        autoValue: 2500,
        formValue: "1000",
        override: false,
      },
      {
        key: "k401",
        label: "401(k)",
        enabled: true,
        accent: "#3B82F6",
        autoValue: 0,
        formValue: "7800.567",
        override: true,
      },
    ];

    const snapshot = buildResolvedInvestmentSnapshot({
      visibleInvestmentFields,
      form: createForm({ roth: "1000", k401Balance: "7800.567" }),
    });

    expect(snapshot).toEqual({
      roth: 2500,
      brokerage: "",
      k401Balance: 7800.57,
    });
  });

  it("buildInvestmentAuditFields derives enabled investment rows from tracking config and overrides", () => {
    const fields = buildInvestmentAuditFields({
      trackingConfig: {
        trackRoth: true,
        trackBrokerage: false,
        track401k: true,
      },
      autoValues: {
        roth: 2500,
        brokerage: 0,
        k401: 7800,
      },
      form: createForm({
        roth: "1000",
        brokerage: "1200",
        k401Balance: "7600",
      }),
      overrides: {
        roth: false,
        brokerage: true,
        k401: false,
      },
    });

    expect(fields).toEqual([
      expect.objectContaining({ key: "roth", enabled: true, autoValue: 2500, override: false }),
      expect.objectContaining({ key: "brokerage", enabled: false, override: true }),
      expect.objectContaining({ key: "k401", enabled: true, autoValue: 7800, override: false }),
    ]);
  });

  it("getInvestmentAuditSourceDisplayLabel compacts verbose linked investment account names", () => {
    expect(
      getInvestmentAuditSourceDisplayLabel({
        id: "plaid-investment:vanguard-roth",
        bucket: "roth",
        label: "MICHAEL LEE JACOBSEN - Roth IRA Brokerage Account - ****3032",
        detail: "Vanguard · linked account",
        accent: "#43F19A",
        amount: 7077.21,
        sourceType: "plaid-account",
        editable: false,
      })
    ).toBe("Roth IRA ••••3032");

    expect(
      getInvestmentAuditSourceDisplayLabel({
        id: "plaid-investment:vanguard-brokerage",
        bucket: "brokerage",
        label: "Vanguard Brokerage Account",
        detail: "Vanguard · linked account",
        accent: "#43F19A",
        amount: 0,
        sourceType: "plaid-account",
        editable: false,
      })
    ).toBe("Brokerage");
  });

  it("splitInvestmentAuditFields keeps overridden or non-empty rows visible and hides deleted rows", () => {
    const fields: InvestmentAuditField[] = [
      {
        key: "roth",
        label: "Roth IRA",
        enabled: true,
        accent: "#8B5CF6",
        autoValue: 2500,
        formValue: "",
        override: false,
      },
      {
        key: "brokerage",
        label: "Brokerage",
        enabled: true,
        accent: "#10B981",
        autoValue: 0,
        formValue: "1400",
        override: false,
      },
      {
        key: "k401",
        label: "401(k)",
        enabled: true,
        accent: "#3B82F6",
        autoValue: 0,
        formValue: "",
        override: false,
      },
    ];

    const { visibleFields, hiddenFields } = splitInvestmentAuditFields(fields, { roth: true });

    expect(visibleFields.map((field) => field.key)).toEqual(["brokerage"]);
    expect(hiddenFields.map((field) => field.key)).toEqual(["roth", "k401"]);
  });

  it("buildAuditCashAccountSnapshot flattens visible checking and savings accounts for submit payloads", () => {
    const checkingMeta = buildCashAccountMeta(
      [
        {
          id: "checking-1",
          accountType: "checking",
          bank: "Chase",
          name: "Total Checking",
          balance: 500,
        },
      ] as any[],
      "checking",
      "Checking"
    );
    const savingsMeta = buildCashAccountMeta(
      [
        {
          id: "savings-1",
          accountType: "savings",
          bank: "Marcus",
          name: "HYSA",
          balance: 2500,
        },
      ] as any[],
      "savings",
      "Savings"
    );

    expect(buildAuditCashAccountSnapshot(checkingMeta, savingsMeta)).toEqual([
      {
        id: "checking-1",
        bank: "Chase",
        name: "Total Checking",
        accountType: "checking",
        amount: "500.00",
        source: "live",
      },
      {
        id: "savings-1",
        bank: "Marcus",
        name: "HYSA",
        accountType: "savings",
        amount: "2500.00",
        source: "live",
      },
    ]);
  });

  it("buildAuditSubmitFormState applies visible investment and cash overrides to the submit snapshot", () => {
    const checkingMeta = buildCashAccountMeta(
      [
        {
          id: "checking-1",
          accountType: "checking",
          bank: "Chase",
          name: "Total Checking",
          balance: 500,
        },
      ] as any[],
      "checking",
      "Checking"
    );
    const savingsMeta = buildCashAccountMeta(
      [
        {
          id: "savings-1",
          accountType: "savings",
          bank: "Marcus",
          name: "HYSA",
          balance: 2500,
        },
      ] as any[],
      "savings",
      "Savings"
    );

    const submitState = buildAuditSubmitFormState({
      form: createForm({
        checking: "400",
        savings: "2500",
        roth: "1000",
        brokerage: "",
        k401Balance: "8000",
      }),
      visibleInvestmentSources: [
        {
          id: "plaid:roth-account",
          bucket: "roth",
          label: "Roth IRA",
          accent: "#8B5CF6",
          amount: 2500,
          detail: "Vanguard · linked account",
          sourceType: "plaid-account",
          editable: false,
        },
        {
          id: "manual-balance:k401",
          bucket: "k401",
          label: "401(k)",
          accent: "#3B82F6",
          amount: 8000,
          detail: "Manual balance",
          sourceType: "manual-balance",
          editable: true,
          formKey: "k401Balance",
        },
      ],
      effectiveCheckingTotal: 600,
      effectiveSavingsTotal: 2500,
      checkingAccountMeta: checkingMeta,
      savingsAccountMeta: savingsMeta,
      visibleCheckingAccountMeta: checkingMeta,
      visibleSavingsAccountMeta: savingsMeta,
      cashAccountOverrides: { "checking-1": "600" },
      checkingOverrideActive: true,
      savingsOverrideActive: false,
      hiddenCheckingCount: 0,
      hiddenSavingsCount: 1,
      currentTime: "08:45",
    });

    expect(submitState).toMatchObject({
      checking: 600,
      savings: 2500,
      roth: 2500,
      brokerage: "",
      k401Balance: 8000,
      includedInvestmentKeys: ["roth", "k401"],
      investmentSnapshot: {
        roth: 2500,
        brokerage: "",
        k401Balance: 8000,
      },
      cashSummary: {
        checkingTotalUsed: 600,
        savingsTotalUsed: 2500,
        linkedCheckingTotal: 500,
        linkedSavingsTotal: 2500,
        checkingOverride: true,
        savingsOverride: true,
      },
      paycheckAddOverride: "",
      time: "08:45",
    });
    expect(submitState.cashAccounts).toEqual([
      {
        id: "checking-1",
        bank: "Chase",
        name: "Total Checking",
        accountType: "checking",
        amount: "600.00",
        source: "live",
        overridden: true,
      },
      {
        id: "savings-1",
        bank: "Marcus",
        name: "HYSA",
        accountType: "savings",
        amount: "2500.00",
        source: "live",
      },
    ]);
  });

  it("keeps audit-input-added goals and assets in persistent config and the audit submit payload", () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValueOnce(1714400000000).mockReturnValueOnce(1714400001000);

    const persistentConfig = appendOtherAssetToConfig(
      appendSavingsGoalToConfig({ savingsGoals: [], otherAssets: [] } as CatalystCashConfig, {
        name: "Emergency Fund",
        currentAmount: 1200,
        targetAmount: 5000,
        targetDate: "2026-12-31",
      }),
      {
        name: "Taxable Brokerage",
        value: 2500,
        liquid: true,
      }
    );
    const visibleSavingsGoals = buildSavingsGoalAuditItems(persistentConfig.savingsGoals);
    const visibleOtherAssets = buildOtherAssetAuditItems(persistentConfig.otherAssets, getOtherAssetSourceId);
    const emptyCheckingMeta = buildCashAccountMeta([], "checking", "Checking");
    const emptySavingsMeta = buildCashAccountMeta([], "savings", "Savings");

    const submitState = buildAuditSubmitFormState({
      form: createForm(),
      visibleInvestmentSources: [],
      effectiveCheckingTotal: null,
      effectiveSavingsTotal: null,
      checkingAccountMeta: emptyCheckingMeta,
      savingsAccountMeta: emptySavingsMeta,
      visibleCheckingAccountMeta: emptyCheckingMeta,
      visibleSavingsAccountMeta: emptySavingsMeta,
      cashAccountOverrides: {},
      checkingOverrideActive: false,
      savingsOverrideActive: false,
      hiddenCheckingCount: 0,
      hiddenSavingsCount: 0,
      visibleSavingsGoals,
      visibleOtherAssets,
      currentTime: "09:00",
    });

    expect(persistentConfig.savingsGoals).toEqual([
      {
        id: "goal_1714400000000",
        name: "Emergency Fund",
        currentAmount: 1200,
        targetAmount: 5000,
        targetDate: "2026-12-31",
      },
    ]);
    expect(persistentConfig.otherAssets).toEqual([
      {
        id: "asset_1714400001000",
        name: "Taxable Brokerage",
        value: 2500,
        liquid: true,
      },
    ]);
    expect(submitState.savingsGoals).toEqual(persistentConfig.savingsGoals);
    expect(submitState.otherAssets).toEqual([
      {
        id: "other-asset:asset_1714400001000",
        name: "Taxable Brokerage",
        value: 2500,
        liquid: true,
      },
    ]);

    nowSpy.mockRestore();
  });

  it("defaults newly added illiquid other assets to excluded from portfolio totals", () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValueOnce(1714400002000);

    const persistentConfig = appendOtherAssetToConfig({ savingsGoals: [], otherAssets: [] } as CatalystCashConfig, {
      name: "Vehicle",
      value: 8500,
      liquid: false,
    });

    expect(persistentConfig.otherAssets).toEqual([
      {
        id: "asset_1714400002000",
        name: "Vehicle",
        value: 8500,
        liquid: false,
      },
    ]);
    expect(persistentConfig.excludedOtherAssetIds).toEqual(["other-asset:asset_1714400002000"]);

    nowSpy.mockRestore();
  });

  it("buildInvestmentAuditSources keeps plaid and manual investment sources distinct within the same bucket", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackBrokerage: true,
        enableHoldings: true,
      },
      holdingBreakdowns: {
        "manual-holding:brokerage:holding_vti": 3000,
        "manual-holding:brokerage:holding_vxus": 1200,
      },
      form: createForm({
        brokerage: "",
      }),
      holdings: {
        brokerage: [{ id: "holding_vti", symbol: "VTI" }, { id: "holding_vxus", symbol: "VXUS" }],
      },
      plaidInvestments: [
        {
          id: "brokerage-linked",
          bucket: "brokerage",
          institution: "Fidelity",
          name: "Taxable Brokerage",
          _plaidBalance: 7600,
        },
      ],
    });

    const { visibleSources, hiddenSources } = splitInvestmentAuditSources(sources, {});

    expect(visibleSources.map((source) => source.id)).toEqual([
      "manual-holding:brokerage:holding_vti",
      "manual-holding:brokerage:holding_vxus",
      "plaid:brokerage-linked",
    ]);
    expect(hiddenSources.map((source) => source.id)).not.toContain("manual-balance:brokerage");
  });

  it("buildInvestmentAuditSources includes crypto Vault holdings as auditable investment sources", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackCrypto: true,
      },
      holdingBreakdowns: {
        "manual-holding:crypto:holding_btc": 4125.55,
      },
      form: createForm(),
      holdings: {
        crypto: [{ id: "holding_btc", symbol: "BTC-USD", shares: "0.08" }],
      },
      plaidInvestments: [],
    });

    expect(sources).toEqual([
      expect.objectContaining({
        id: "manual-holding:crypto:holding_btc",
        bucket: "crypto",
        label: "BTC-USD",
        detail: "Manual holding · 0.08 units",
        amount: 4125.55,
        sourceType: "manual-holdings",
        editable: false,
      }),
    ]);
  });

  it("buildInvestmentAuditSources includes HSA Vault holdings as auditable investment sources", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackHSA: true,
      },
      holdingBreakdowns: {},
      form: createForm(),
      holdings: {
        hsa: [{ id: "holding_vtsax", symbol: "VTSAX", shares: "3", manualValue: "900" }],
      },
      plaidInvestments: [],
    });

    expect(sources).toEqual([
      expect.objectContaining({
        id: "manual-holding:hsa:holding_vtsax",
        bucket: "hsa",
        label: "VTSAX",
        detail: "Manual holding · 3 sh",
        amount: 900,
        sourceType: "manual-holdings",
        editable: false,
      }),
    ]);
  });

  it("buildInvestmentAuditSources keeps Roth, brokerage, and 401k sources while adding crypto and HSA", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
        trackBrokerage: true,
        track401k: true,
        trackCrypto: true,
        trackHSA: true,
        enableHoldings: true,
      },
      holdingBreakdowns: {
        "manual-holding:crypto:holding_eth": 1800,
        "manual-holding:hsa:holding_schw": 700,
      },
      form: createForm({
        roth: "1000",
        brokerage: "2000",
        k401Balance: "3000",
      }),
      holdings: {
        crypto: [{ id: "holding_eth", symbol: "ETH-USD", shares: "1" }],
        hsa: [{ id: "holding_schw", symbol: "SCHW", shares: "10" }],
      },
      plaidInvestments: [],
    });

    expect(sources.map((source) => source.id)).toEqual([
      "manual-balance:roth",
      "manual-balance:brokerage",
      "manual-balance:k401",
      "manual-holding:hsa:holding_schw",
      "manual-holding:crypto:holding_eth",
    ]);
    expect(sources.map((source) => source.bucket)).toEqual(["roth", "brokerage", "k401", "hsa", "crypto"]);
  });

  it("treats concrete Vault holdings as audit sources without legacy tracking toggles", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: false,
        trackRothContributions: false,
        trackBrokerage: false,
        track401k: false,
        trackCrypto: false,
        enableHoldings: true,
      },
      form: createForm(),
      holdings: {
        roth: [{ id: "holding_roth", symbol: "VTI", shares: "1", manualValue: "1200" }],
        k401: [{ id: "holding_401", symbol: "Target Fund", shares: "1", manualValue: "8400" }],
      },
      plaidInvestments: [
        {
          id: "linked_brokerage",
          bucket: "brokerage",
          institution: "Fidelity",
          name: "Taxable Brokerage",
          _plaidBalance: 3600,
        },
      ],
    });

    expect(sources).toEqual([
      expect.objectContaining({ bucket: "roth", amount: 1200, sourceType: "manual-holdings" }),
      expect.objectContaining({ bucket: "brokerage", amount: 3600, sourceType: "plaid-account" }),
      expect.objectContaining({ bucket: "k401", amount: 8400, sourceType: "manual-holdings" }),
    ]);
  });

  it("buildAuditSubmitFormState carries crypto and HSA investment sources into the audit payload", () => {
    const emptyCheckingMeta = buildCashAccountMeta([], "checking", "Checking");
    const emptySavingsMeta = buildCashAccountMeta([], "savings", "Savings");

    const submitState = buildAuditSubmitFormState({
      form: createForm(),
      visibleInvestmentSources: [
        {
          id: "manual-holding:crypto:holding_btc",
          bucket: "crypto",
          label: "BTC-USD",
          accent: "#F59E0B",
          amount: 4125.55,
          detail: "Manual holding · 0.08 units",
          sourceType: "manual-holdings",
          editable: false,
        },
        {
          id: "manual-holding:hsa:holding_vtsax",
          bucket: "hsa",
          label: "VTSAX",
          accent: "#06B6D4",
          amount: 900,
          detail: "Manual holding · 3 sh",
          sourceType: "manual-holdings",
          editable: false,
        },
      ],
      effectiveCheckingTotal: null,
      effectiveSavingsTotal: null,
      checkingAccountMeta: emptyCheckingMeta,
      savingsAccountMeta: emptySavingsMeta,
      visibleCheckingAccountMeta: emptyCheckingMeta,
      visibleSavingsAccountMeta: emptySavingsMeta,
      cashAccountOverrides: {},
      checkingOverrideActive: false,
      savingsOverrideActive: false,
      hiddenCheckingCount: 0,
      hiddenSavingsCount: 0,
      currentTime: "10:15",
    });

    expect(submitState.includedInvestmentKeys).toEqual(["hsa", "crypto"]);
    expect(submitState.investmentSnapshot).toMatchObject({
      hsaBalance: 900,
      cryptoValue: 4125.55,
    });
    expect(submitState.investments).toEqual([
      expect.objectContaining({ id: "manual-holding:crypto:holding_btc", bucket: "crypto", amount: 4125.55 }),
      expect.objectContaining({ id: "manual-holding:hsa:holding_vtsax", bucket: "hsa", amount: 900 }),
    ]);
  });

  it("does not create a generic manual investment bucket when a linked source already covers that bucket", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
      },
      form: createForm({
        roth: "6362.74",
      }),
      plaidInvestments: [
        {
          id: "roth-linked",
          bucket: "roth",
          institution: "Vanguard",
          name: "Michael Roth IRA",
          _plaidBalance: 6362.74,
        },
      ],
    });

    expect(sources.map((source) => source.id)).toEqual(["plaid:roth-linked"]);
  });

  it("does not create a generic manual investment bucket when the linked total has only drifted slightly", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
      },
      form: createForm({
        roth: "6356.64",
      }),
      plaidInvestments: [
        {
          id: "roth-linked",
          bucket: "roth",
          institution: "Vanguard",
          name: "Michael Roth IRA",
          _plaidBalance: 6362.74,
        },
      ],
    });

    expect(sources.map((source) => source.id)).toEqual(["plaid:roth-linked"]);
  });

  it("treats legacy linked investment balances as concrete sources for the same bucket", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
      },
      form: createForm({
        roth: "6362.74",
      }),
      plaidInvestments: [
        {
          id: "legacy-roth-linked",
          bucket: "roth",
          institution: "Vanguard",
          name: "Legacy Roth IRA",
          balance: 6362.74,
        } as never,
      ],
    });

    expect(sources.map((source) => source.id)).toEqual(["plaid:legacy-roth-linked"]);
  });

  it("treats display-cased linked investment buckets as concrete sources", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackBrokerage: true,
      },
      form: createForm({
        brokerage: "",
      }),
      plaidInvestments: [
        {
          id: "brokerage-linked",
          bucket: "Brokerage",
          institution: "Fidelity",
          name: "Taxable Brokerage",
          _plaidBalance: 4800,
        } as never,
      ],
    });

    expect(sources).toEqual([
      expect.objectContaining({
        id: "plaid:brokerage-linked",
        bucket: "brokerage",
        amount: 4800,
      }),
    ]);
  });

  it("does not create a stale manual investment source when a linked bucket is live and override is off", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
      },
      form: createForm({
        roth: "1200",
      }),
      plaidInvestments: [
        {
          id: "roth-linked",
          bucket: "roth",
          institution: "Vanguard",
          name: "Michael Roth IRA",
          _plaidBalance: 6362.74,
        },
      ],
    });

    expect(sources.map((source) => source.id)).toEqual(["plaid:roth-linked"]);
  });

  it("keeps a distinct manual investment source when a manual override is explicit", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
        overrideRothValue: true,
      },
      form: createForm({
        roth: "1200",
      }),
      plaidInvestments: [
        {
          id: "roth-linked",
          bucket: "roth",
          institution: "Vanguard",
          name: "Michael Roth IRA",
          _plaidBalance: 6362.74,
        },
      ],
    });

    expect(sources.map((source) => source.id)).toEqual(["manual-balance:roth", "plaid:roth-linked"]);
  });

  it("keeps a manual investment source when no linked or holding source exists for that bucket", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
      },
      form: createForm({
        roth: "1200",
      }),
      plaidInvestments: [],
      holdings: {},
    });

    expect(sources.map((source) => source.id)).toEqual(["manual-balance:roth"]);
  });

  it("does not assume a manual investment bucket exists when there is no real balance to include", () => {
    const sources = buildInvestmentAuditSources({
      trackingConfig: {
        trackRoth: true,
      },
      form: createForm({
        roth: "",
      }),
      plaidInvestments: [],
      holdings: {},
    });

    expect(sources).toEqual([]);
  });
});
