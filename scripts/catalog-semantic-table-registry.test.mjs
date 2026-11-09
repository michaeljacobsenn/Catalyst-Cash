import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { discoverSemanticTables } from "./catalog-semantic-table-registry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixtureRoot(relative, source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-semantic-registry-"));
  temporaryRoots.push(root);
  const registry = path.join(root, "catalog/stale-table-registry.json");
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  fs.writeFileSync(registry, JSON.stringify({ schemaVersion: 5, entries: [] }, null, 2) + "\n");
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, source);
  return root;
}

function claimBindings(relative, source) {
  const { candidates } = discoverSemanticTables(fixtureRoot(relative, source), { asOf: "2026-09-03" });
  return (candidates || [])
    .filter((candidate) => candidate.kind === "claim")
    .map((candidate) => candidate.binding)
    .sort();
}

function realRegistry() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/stale-table-registry.json"), "utf8"));
}

describe("semantic claim scanner exclusions", () => {
  it("does not treat presentation geometry constants as factual claims", () => {
    expect(claimBindings("src/modules/layoutFixture.ts", [
      'const AUDIT_SETUP_SECTION_GAP = 12;',
      'const REWARDS_SECTION_SPACING = 14;',
      'const DEBT_ROW_GRID = "minmax(0, 1fr) 34px";',
      'const AUDIT_CONTENT_TOP_RESERVE_PX = 48;',
      "",
    ].join("\n"))).toEqual([]);
  });

  it("does not treat gesture and control-rendering thresholds as factual claims", () => {
    expect(claimBindings("src/modules/gestureFixture.ts", [
      'const DISMISS_THRESHOLD = 0.3;',
      'const VELOCITY_THRESHOLD = 0.55;',
      'const SHEET_DISMISS_THRESHOLD_PX = 92;',
      'const NATIVE_SELECT_THRESHOLD = 8;',
      "",
    ].join("\n"))).toEqual([]);
  });

  it("does not treat mutable module-scope bindings as factual claims", () => {
    expect(claimBindings("src/modules/mutableFixture.ts", 'let catalogUpdateToastShown = false;\n')).toEqual([]);
  });

  it("still discovers the same binding when it is an immutable const", () => {
    expect(claimBindings("src/modules/immutableFixture.ts", 'const catalogUpdateToastShown = false;\n'))
      .toEqual(["catalogUpdateToastShown"]);
  });

  // The presentation veto is deliberately separate from NON_FACTUAL_SCALAR_NAME_PATTERN,
  // which is also applied to nested property claims. Folding these tokens into the
  // shared pattern silently suppressed genuine nested financial claims.
  it("does not suppress nested property claims that carry presentation word stems", () => {
    const { candidates } = discoverSemanticTables(fixtureRoot("src/modules/nestedFixture.ts", [
      "export function buildOfferSummary() {",
      "  return {",
      "    feeGrid: 95,",
      "    apyGap: 4.25,",
      "    rewardRateGrid: 5,",
      "    bonusGapAmount: 200,",
      "  };",
      "}",
      "",
    ].join("\n")), { asOf: "2026-09-03" });
    expect((candidates || []).filter((candidate) => candidate.kind === "claim")).toHaveLength(4);
  });

  it.each([
    ["GAP_CARD_REWARD_RATE", "0.05"],
    ["REWARD_RATE_GRID", "5"],
    ["SPEND_VELOCITY_LIMIT", "5000"],
    ["COVERAGE_GAP_THRESHOLD", "250"],
    ["AIRLINE_FEE_CREDIT_PX", "200"],
  ])("never suppresses %s, whose name carries money vocabulary", (binding, value) => {
    expect(claimBindings("src/modules/moneyFixture.ts", `const ${binding} = ${value};\n`))
      .toEqual([binding]);
  });

  it("suppresses only mutable booleans, never a mutable numeric or string fact", () => {
    expect(claimBindings("src/modules/flagFixture.ts", "let catalogUpdateToastShown = false;\n"))
      .toEqual([]);
    expect(claimBindings("src/modules/countFixture.ts", "let PLAID_INSTITUTION_COUNT = 12000;\n"))
      .toEqual(["PLAID_INSTITUTION_COUNT"]);
    expect(claimBindings("src/modules/apyFixture.ts", "var CURRENT_SAVINGS_APY = 0.0425;\n"))
      .toEqual(["CURRENT_SAVINGS_APY"]);
  });

  it("still discovers genuine factual scalars that merely contain excluded word stems", () => {
    expect(claimBindings("src/modules/factualFixture.ts", [
      'const MAX_PRICE_REVIEW_DISMISSALS_PER_LIST = 3;',
      'const ANNUAL_FEE_AMOUNT = 95;',
      "",
    ].join("\n"))).toEqual(["ANNUAL_FEE_AMOUNT", "MAX_PRICE_REVIEW_DISMISSALS_PER_LIST"]);
  });
});

describe("resolved semantic exemptions", () => {
  it("carries no expired exemption and keeps 61 live synthetic or protocol exemptions", () => {
    const entries = realRegistry().entries;
    const exempt = entries.filter((entry) => entry.disposition === "exempt");
    expect(exempt).toHaveLength(61);
    expect(exempt.filter((entry) => Date.parse(entry.expiresAt) <= Date.now())).toEqual([]);
  });

  it("owns the twelve runtime protocol identifiers canonically", () => {
    const owned = new Map(realRegistry().entries
      .filter((entry) => entry.disposition === "owned")
      .map((entry) => [`${entry.path}#${entry.binding}`, entry]));
    const protocols = [
      "src/modules/dashboard/auditAccuracyPreferences.ts#AUDIT_ACCURACY_PREFERENCE_KEY",
      "src/modules/ratePrompt.js#DB_KEY_HAS_RATED",
      "src/modules/ratePrompt.js#RATE_PROMPT_EVENT",
      "src/modules/rewardRateCorrections.ts#REWARD_RATE_CORRECTIONS_KEY",
      "src/modules/rewardsDecisionContext.ts#ACTIVE_OFFERS_KEY",
      "src/modules/rewardsHistory.ts#REWARDS_HISTORY_UPDATED_EVENT",
      "src/modules/rewardsRuntime.js#REWARDS_RUNTIME_UPDATED_EVENT",
      "src/modules/signupBonusCleanup.js#SIGNUP_BONUSES_KEY",
      "src/modules/signupBonusCleanup.js#SIGNUP_BONUS_NOTIFIED_KEY",
      "src/modules/signupBonuses.ts#SIGNUP_BONUSES_UPDATED_EVENT",
      "src/modules/signupBonuses.ts#SIGNUP_BONUS_ARCHIVE_KEY",
      "src/modules/subscription.js#KC_AUDIT_STATE_KEY",
    ];
    expect(protocols).toHaveLength(12);
    for (const declaration of protocols) {
      expect(owned.get(declaration)).toMatchObject({
        surface: "APP_RUNTIME_CONFIG",
        coverageRole: "CANONICAL_DETERMINISTIC",
      });
    }
  });

  it("owns the three renewal savings outcome signals as derived claims", () => {
    const owned = new Map(realRegistry().entries
      .filter((entry) => entry.disposition === "owned")
      .map((entry) => [`${entry.path}#${entry.binding}`, entry]));
    for (const binding of ["READ", "SHADOW", "WRITE"]) {
      expect(owned.get(
        `src/modules/tabs/renewals/useRenewalSavingsOutcomes.ts#SAVINGS_OUTCOME_${binding}_ERROR`,
      )).toMatchObject({
        surface: "HARDCODED_APP_FACTUAL_CLAIMS",
        coverageRole: "DERIVED",
      });
    }
  });

  it("keeps the scanner false positives out of the registry", () => {
    const declarations = new Set(realRegistry().entries.map((entry) => `${entry.path}#${entry.binding}`));
    for (const declaration of [
      "src/modules/hooks/useSwipeGesture.ts#DISMISS_THRESHOLD",
      "src/modules/hooks/useSwipeGesture.ts#VELOCITY_THRESHOLD",
      "src/modules/rewards/CatalogFreshnessPill.tsx#catalogUpdateToastShown",
      "src/modules/tabs/AuditTab.tsx#AUDIT_CONTENT_TOP_RESERVE_PX",
      "src/modules/tabs/InputForm.tsx#AUDIT_SETUP_SECTION_GAP",
      "src/modules/tabs/addAccount/constants.ts#SHEET_DISMISS_THRESHOLD_PX",
      "src/modules/tabs/inputForm/DebtBalancesSection.tsx#DEBT_ROW_GRID",
      "src/modules/tabs/rewardsCompactRecords.ts#REWARDS_SECTION_CONTENT_GAP",
      "src/modules/tabs/rewardsCompactRecords.ts#REWARDS_SECTION_SPACING",
      "src/modules/tabs/setupWizard/primitives.tsx#NATIVE_SELECT_THRESHOLD",
    ]) expect(declarations.has(declaration)).toBe(false);
  });
});

describe("consolidated signup bonus storage keys", () => {
  it("declares each shared storage key exactly once and preserves its persisted value", () => {
    const cleanup = fs.readFileSync(path.join(ROOT, "src/modules/signupBonusCleanup.js"), "utf8");
    expect(cleanup).toContain('export const SIGNUP_BONUSES_KEY = "cw-signup-bonuses";');
    expect(cleanup).toContain('export const SIGNUP_BONUS_NOTIFIED_KEY = "cw-signup-bonus-notified";');

    const context = fs.readFileSync(path.join(ROOT, "src/modules/rewardsDecisionContext.ts"), "utf8");
    expect(context).not.toMatch(/const SIGNUP_BONUSES_KEY\s*=/);
    // Imported for local use and re-exported, so the public surface is unchanged.
    expect(context).toContain('import { SIGNUP_BONUSES_KEY } from "./signupBonusCleanup.js";');
    expect(context).toContain("export { SIGNUP_BONUSES_KEY };");

    const panel = fs.readFileSync(path.join(ROOT, "src/modules/tabs/SignupBonusPanel.tsx"), "utf8");
    expect(panel).not.toMatch(/const SIGNUP_BONUS_NOTIFIED_KEY\s*=/);
    expect(panel).toContain('import { SIGNUP_BONUS_NOTIFIED_KEY } from "../signupBonusCleanup.js";');
  });

  it("registers exactly one registry entry per shared storage key", () => {
    const entries = realRegistry().entries;
    for (const binding of ["SIGNUP_BONUSES_KEY", "SIGNUP_BONUS_NOTIFIED_KEY"]) {
      const matches = entries.filter((entry) => entry.binding === binding);
      expect(matches).toHaveLength(1);
      expect(matches[0].path).toBe("src/modules/signupBonusCleanup.js");
    }
  });
});
