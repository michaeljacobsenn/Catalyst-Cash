import { describe, expect, it } from "vitest";

import { getAuditJsonSchema, getJsonWrapper } from "./auditOutputContract.js";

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

describe("auditOutputContract", () => {
  it("keeps every strict object schema OpenAI-compatible", () => {
    const schema = getAuditJsonSchema();
    const violations = collectStrictObjectViolations(schema);
    expect(violations).toEqual([]);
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
});
