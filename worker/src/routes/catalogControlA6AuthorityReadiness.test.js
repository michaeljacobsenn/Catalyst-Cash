import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import {
  A6_AUTHORITY_STORAGE_COLUMNS,
  getA6AuthorityReadiness,
} from "./catalogControlA6AuthorityReadiness.js";
import {
  AUTH_TOKEN,
  CONTROL_TOKEN,
  makeEnv,
  makePolicy,
  signingMaterial,
} from "./catalogControlA6AuthorityTestSupport.js";

function schemaDb(missing = null) {
  return { prepare(sql) {
    const table = sql.match(/^PRAGMA table_info\(([^)]+)\)$/)?.[1];
    return { bind() { return this; }, async all() {
      return { results: (A6_AUTHORITY_STORAGE_COLUMNS[table] || [])
        .filter((name) => name !== missing).map((name) => ({ name })) };
    } };
  } };
}

describe("optional A6 authority readiness", () => {
  it("does not participate until configured, then requires exact tokens, release, signer and 0032 schema", async () => {
    expect(await getA6AuthorityReadiness({})).toEqual({
      enabled: false, ready: false, errors: ["a6_authority_not_configured"],
    });
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const ready = makeEnv(material, policy, { DB: schemaDb() });
    expect(await getA6AuthorityReadiness(ready)).toEqual({ enabled: true, ready: true, errors: [] });
    expect(await getA6AuthorityReadiness({ ...ready,
      CATALOG_CONTROL_ADAPTER_CURRENT: "false", CATALOG_CONTROL_ADAPTER_STATUS: "BLOCKED",
    })).toEqual({ enabled: true, ready: true, errors: [] });

    const missingColumn = await getA6AuthorityReadiness({ ...ready, DB: schemaDb("signed_successor_authority_json") });
    expect(missingColumn.ready).toBe(false);
    expect(missingColumn.errors).toContain("a6_authority_storage_schema_invalid:a6_authority_controls");

    const aliased = await getA6AuthorityReadiness({ ...ready,
      CATALOG_A6_AUTHORITY_TOKEN: AUTH_TOKEN,
      CATALOG_A6_AUTHORITY_CONTROL_TOKEN: AUTH_TOKEN });
    expect(aliased.ready).toBe(false);
    expect(aliased.errors).toEqual(expect.arrayContaining([
      "a6_authority_issuance_token_not_separated", "a6_authority_control_token_not_separated",
    ]));
    expect(CONTROL_TOKEN).not.toBe(AUTH_TOKEN);
  });
});
