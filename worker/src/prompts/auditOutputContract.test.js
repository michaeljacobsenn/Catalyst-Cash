import { afterEach, describe, expect, it, vi } from "vitest";

import { COMPACT_STATE_SCHEMA } from "./financialDoctrine.js";
import { getAuditJsonSchema, getJsonWrapper, getProviderTweaks } from "./auditOutputContract.js";

function collectStrictObjectViolations(schema, path = "root", violations = []) {
  if (!schema || typeof schema !== "object") return violations;

  const isObjectSchema =
    schema.type === "object" ||
    (Array.isArray(schema.type) && schema.type.includes("object"));

  if (isObjectSchema && schema.properties && schema.additionalProperties === false) {
    const propertyKeys = Object.keys(schema.properties);
    const required = Array.isArray(schema.required) ? schema.required : [];
    const missing = propertyKeys.filter((key) => !required.includes(key));
    if (missing.length > 0) {
      violations.push({ path, missing });
    }
  }

  if (schema.properties && typeof schema.properties === "object") {
    for (const [key, child] of Object.entries(schema.properties)) {
      collectStrictObjectViolations(child, `${path}.properties.${key}`, violations);
    }
  }

  if (schema.items) {
    collectStrictObjectViolations(schema.items, `${path}.items`, violations);
  }

  return violations;
}

function collectObjectNodesMissingStrictFlag(schema, path = "root", violations = []) {
  if (!schema || typeof schema !== "object") return violations;

  const isObjectSchema =
    schema.type === "object" ||
    (Array.isArray(schema.type) && schema.type.includes("object"));

  if (isObjectSchema && schema.additionalProperties !== false) {
    violations.push(path);
  }

  if (schema.properties && typeof schema.properties === "object") {
    for (const [key, child] of Object.entries(schema.properties)) {
      collectObjectNodesMissingStrictFlag(child, `${path}.properties.${key}`, violations);
    }
  }

  if (schema.items) {
    collectObjectNodesMissingStrictFlag(schema.items, `${path}.items`, violations);
  }

  return violations;
}

describe("auditOutputContract", () => {
  it("keeps every strict object schema OpenAI-compatible", () => {
    const schema = getAuditJsonSchema();
    const violations = collectStrictObjectViolations(schema);
    expect(violations).toEqual([]);
  });

  it("marks every object node additionalProperties:false", () => {
    // Strict mode also rejects object nodes that merely omit the flag; the
    // violations walk above only inspects nodes that already carry it.
    expect(collectObjectNodesMissingStrictFlag(getAuditJsonSchema())).toEqual([]);
  });

  it("includes nullable strategic doctrine classification fields", () => {
    const schema = getAuditJsonSchema();

    expect(schema.properties.financialStage.enum).toEqual(["crisis", "stabilize", "debt_attack", "foundation", "wealth_building", "optimize", null]);
    expect(schema.properties.incomeStability.enum).toEqual(["stable", "variable", "irregular", null]);
    expect(schema.properties.debtMethod.enum).toEqual(["avalanche", "snowball", "hybrid", "none", null]);
    expect(schema.required).toContain("financialStage");
    expect(schema.required).toContain("incomeStability");
    expect(schema.required).toContain("debtMethod");
    expect(schema.required).toContain("compactState");
    expect(schema.properties.compactState.type).toEqual(["object", "null"]);
    expect(schema.properties.compactState.properties.staleStageAfterDays.default).toBe(7);
    expect(schema.properties.compactState.properties.staleBalancesAfterDays.default).toBe(14);
  });

  it("requires monthly audit categories as strict array totals", () => {
    const schema = getAuditJsonSchema();

    expect(schema.required).toContain("categories");
    expect(schema.properties.categories.type).toBe("array");
    expect(schema.properties.categories.description).toContain("budget category");
    expect(schema.properties.categories.items.additionalProperties).toBe(false);
    expect(schema.properties.categories.items.required).toEqual(["name", "total"]);
    expect(schema.properties.categories.items.properties.name.type).toBe("string");
    expect(schema.properties.categories.items.properties.total.description).toContain("Monthly dollar total");
    expect(schema.properties.categories.items.properties.total.description).toContain("not weekly or cycle-based");
  });

  it("anchors compactState as non-null whenever financialStage is classified", () => {
    const wrapper = getJsonWrapper("openai", "$");

    expect(wrapper).toContain("Populate compactState whenever financialStage is non-null");
    expect(wrapper).toContain("use null only when stage classification is impossible");
    expect(wrapper).toContain("If compactState.investing.gate is \"blocked\"");
    expect(wrapper).toContain("investments.gateStatus = compactState.investing.gate label");
    expect(wrapper).toContain("never mention investing, index funds, 401k, Roth, brokerage, IRA, match, or retirement");
  });

  it("freezes the remaining contract enums", () => {
    const schema = getAuditJsonSchema();

    expect(COMPACT_STATE_SCHEMA.properties.investing.properties.gate.enum).toEqual([
      "blocked",
      "match_only",
      "open",
    ]);
    expect(schema.properties.headerCard.properties.status.enum).toEqual(["GREEN", "YELLOW", "RED"]);
    expect(schema.properties.headerCard.properties.confidence.enum).toEqual(["high", "medium", "low", null]);
    expect(schema.properties.weeklyMoves.items.properties.priority.enum).toEqual([
      "required",
      "deadline",
      "promo",
      "optional",
    ]);
  });

  it("requires complete decision evidence for moves and the copied next action", () => {
    const schema = getAuditJsonSchema();
    const weeklyEvidence = schema.properties.weeklyMoves.items.properties.decisionEvidence;
    const nextEvidence = schema.properties.nextAction.properties.decisionEvidence;
    const requiredEvidence = [
      "evidenceRefs",
      "confidence",
      "expectedImpact",
      "keyAssumption",
      "blocker",
      "alternative",
      "expiresAt",
      "confirmationRequired",
    ];

    expect(schema.properties.weeklyMoves.items.required).toContain("decisionEvidence");
    expect(schema.properties.nextAction.required).toContain("decisionEvidence");
    expect(weeklyEvidence.required).toEqual(requiredEvidence);
    expect(nextEvidence.required).toEqual(requiredEvidence);

    const wrapper = getJsonWrapper("openai", "$");
    expect(wrapper).toContain("using only printed [snapshot:...] or [scenario:...] refs");
    expect(wrapper).toContain("require confirmation for stale, conflicting, incomplete, irreversible, or external actions");
    expect(wrapper).toContain("including decisionEvidence");
  });

  it("keeps the nextAction literal-copy rule and gateStatus labels", () => {
    const wrapper = getJsonWrapper("openai", "$");

    expect(wrapper).toMatch(/nextAction MUST equal weeklyMoves\[0\] exactly/);
    expect(wrapper).toContain('blocked="Guarded. Safety first."');
    expect(wrapper).toContain('match_only="Match only."');
    expect(wrapper).toContain('open="Open"');
  });
});

describe("provider directive mapping", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps known ids to their own directive blocks", () => {
    expect(getProviderTweaks("openai")).toContain("<openai_system_directive>");
    expect(getProviderTweaks("claude")).toContain("<claude_system_directive>");
    expect(getProviderTweaks("anthropic")).toContain("<claude_system_directive>");
    expect(getProviderTweaks("gemini")).toContain("<gemini_system_directive>");
  });

  it("defaults empty ids to openai silently", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProviderTweaks(null)).toContain("<openai_system_directive>");
    expect(getProviderTweaks(undefined)).toContain("<openai_system_directive>");
    expect(getProviderTweaks("")).toContain("<openai_system_directive>");
    expect(warn).not.toHaveBeenCalled();
  });

  it("defaults unknown ids to openai with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProviderTweaks("mystery-model-vendor")).toContain("<openai_system_directive>");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
