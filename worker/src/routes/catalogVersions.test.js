import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { verifyCatalogEnvelopeSignature } from "../../../shared/catalogEnvelopeSignature.js";
import { automatedCatalogSections, catalogSectionRows } from "../../../shared/catalogRowFreshness.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { catalogLinkHosts, evaluateCatalogUpdate, reviewedRowHash } from "../../../shared/catalogUpdateRules.js";
import { buildDailyCatalogStart } from "../../../scripts/build-daily-catalog-start.mjs";
import { catalogPublisherMessage } from "../lib/catalogPublisherAuth.js";
import { catalogSourceCanonicalHash } from "../lib/catalogSourceIntegrity.js";
import { registeredOfficialHosts } from "../lib/catalogTrustedHosts.js";
import { buildHeaders } from "../lib/http.js";
import { runCatalogControlScheduled } from "./catalogControlScheduled.js";
import { handleCatalogRoute } from "./catalogRoutes.js";
import { handleCatalogVersionRoute, loadCatalogPipelineStatus, monitorCatalogPipeline } from "./catalogVersions.js";
import { handleHealthRoute } from "./healthRoute.js";

const START = Date.parse("2026-12-26T14:00:00.000Z");
const HOUR = 3_600_000;
const at = (hours) => new Date(START + hours * HOUR);
const b64 = (bytes) => Buffer.from(bytes).toString("base64url");

function sqliteD1() {
  const database = new DatabaseSync(":memory:");
  database.exec(readFileSync(new URL("../../migrations/0040_catalog_versions.sql", import.meta.url), "utf8"));
  return {
    database,
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...next) { values = next; return statement; },
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values) }; },
        async run() { return { meta: { changes: Number(database.prepare(sql).run(...values).changes) } }; },
      };
      return statement;
    },
  };
}

function baseContent(checked = at(0)) {
  const iso = checked.toISOString();
  return {
    PUBLIC_WELCOME_BONUSES: [
      { id: "bonus:chase-a", issuer: "Chase", cardName: "Card A", title: "Card A bonus", rewardAmount: 60000,
        rewardCurrency: "CHASE_UR", spendRequired: 4000, spendWindowDays: 90, verifiedAt: iso.slice(0, 10),
        source: "https://creditcards.chase.com/a", cardMatchers: [{ issuer: "Chase", names: ["Card A"] }], notes: "n" },
      { id: "bonus:citi-b", issuer: "Citi", cardName: "Card B", title: "Card B bonus", rewardAmount: 200,
        rewardCurrency: "CASH", spendRequired: 1500, spendWindowDays: 180, verifiedAt: iso.slice(0, 10),
        source: "https://www.citi.com/b", cardMatchers: [{ issuer: "Citi", names: ["Card B"] }], notes: "n" },
    ],
    REWARDS_CATALOG: { "Card A": { currency: "CASH", "catch-all": 1, dining: 3, source: "https://creditcards.chase.com/a" } },
    CANCELLATION_LINKS: { netflix: "https://www.netflix.com/cancelplan" },
    LOYALTY_PROGRAMS: [{ id: "x" }],
    ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows: {
      PUBLIC_WELCOME_BONUSES: { "bonus:chase-a": iso, "bonus:citi-b": iso },
      REWARDS_CATALOG: { "Card A": iso },
      CANCELLATION_LINKS: { netflix: iso },
    } },
  };
}

/** What the Mac sends after a reviewer approved exactly this row of this content. */
function review(content, section, rowId, extra = {}) {
  const row = catalogSectionRows(section, content[section])?.get(rowId);
  return {
    section, rowId, approved: true, quote: "Earn 70,000 bonus points", pageHash: "a".repeat(64),
    sourceUrl: typeof row === "string" ? row : row?.source, rowHash: reviewedRowHash(row ?? null),
    facts: typeof row === "string" ? ["link"] : Object.keys(row || {}).filter((key) => !["source", "notes", "title", "verifiedAt"].includes(key)), ...extra,
  };
}
const chaseReview = (content, extra) => review(content, "PUBLIC_WELCOME_BONUSES", "bonus:chase-a", extra);

let publisher;
let stranger;
let signingEnv;
let pinnedKeys;

async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    privateKey: pair.privateKey,
    pkcs8: b64(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
    spki: b64(await crypto.subtle.exportKey("spki", pair.publicKey)),
  };
}

beforeAll(async () => {
  publisher = await keyPair();
  stranger = await keyPair();
  const signer = await keyPair();
  pinnedKeys = { [ACTIVE_CATALOG_SIGNING_KEY_ID]: signer.spki };
  signingEnv = {
    CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: signer.pkcs8,
    CATALOG_PUBLISHER_PUBLIC_KEY: publisher.spki,
  };
});

let env;
let sendAlert;

async function send(payload, { now = at(0), key = publisher, time = now, tamper = "", method = "POST" } = {}) {
  const url = new URL("https://api.test/api/catalog/versions");
  const body = JSON.stringify(payload);
  const iso = time.toISOString();
  const signature = b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey,
    await catalogPublisherMessage({ method, pathname: url.pathname, time: iso, body })));
  const request = new Request(url, { method, body: body + tamper, headers: {
    "X-Catalog-Publisher-Time": iso, "X-Catalog-Publisher-Signature": signature } });
  const response = await handleCatalogVersionRoute({ request, url, env, cors: {}, buildHeaders, now, sendAlert });
  return { status: response.status, body: await response.json() };
}

async function read(headers = {}) {
  const url = new URL("https://api.test/data/catalog.json");
  return handleCatalogRoute({ request: new Request(url, { headers }), url, env, cors: {}, buildHeaders,
    getCatalogControlLiveReadiness: async () => ({ catalogReady: false }) });
}

/** The next day's content: every row rechecked, plus an optional edit. */
function next(hours, edit = () => {}) {
  const content = baseContent(at(hours));
  edit(content);
  return content;
}

async function release() {
  const content = baseContent();
  env.CATALOG_PIPELINE_RELEASE_HASH = await catalogSourceCanonicalHash(content);
  const result = await send({ action: "publish", baseVersionId: 0, content });
  expect(result.status).toBe(201);
  return result;
}

beforeEach(() => {
  env = { ...signingEnv, DB: sqliteD1() };
  sendAlert = vi.fn(async () => ({ ok: true }));
});

describe("publisher authentication", () => {
  it.each([
    ["another key", async () => ({ key: stranger })],
    ["an altered body", async () => ({ tamper: " " })],
    ["an old request", async () => ({ time: at(-1) })],
    ["a request from the future", async () => ({ time: at(1) })],
  ])("refuses %s", async (_name, options) => {
    const result = await send({ action: "publish", baseVersionId: 0, content: baseContent() }, await options());
    expect(result.status).toBe(401);
  });

  it("refuses everything until a publisher key is configured", async () => {
    env.CATALOG_PUBLISHER_PUBLIC_KEY = "UNSET";
    expect((await send({ action: "notice", key: "abc", message: "a long enough message" })).status).toBe(401);
    expect(sendAlert).not.toHaveBeenCalled();
  });
});

describe("first version", () => {
  it("accepts only the catalog pinned in the Worker", async () => {
    const refused = await send({ action: "publish", baseVersionId: 0, content: baseContent() });
    expect(refused).toMatchObject({ status: 409, body: { error: "catalog_release_required" } });
    expect((await release()).body).toMatchObject({ versionId: 1, kind: "release" });
  });

  it("starts from the reviewed catalog in this repository, then accepts its first daily check", async () => {
    const { content, hash } = await buildDailyCatalogStart();
    const configured = readFileSync(new URL("../../wrangler.toml", import.meta.url), "utf8");
    expect(configured).toContain(`CATALOG_PIPELINE_RELEASE_HASH = "${hash}"`);
    // Every section is listed, and none claims a check.
    expect(Object.keys(content.ROW_FRESHNESS.rows).sort()).toEqual([...automatedCatalogSections(), "VALUATIONS"].sort());
    expect(Object.values(content.ROW_FRESHNESS.rows).every((checks) => Object.keys(checks).length === 0)).toBe(true);
    env.CATALOG_PIPELINE_RELEASE_HASH = hash;
    expect((await send({ action: "publish", baseVersionId: 0, content })).body).toMatchObject({ versionId: 1, kind: "release" });

    const checked = at(24).toISOString();
    const rows = Object.fromEntries(automatedCatalogSections().map((section) => [
      section, Object.fromEntries([...catalogSectionRows(section, content[section]).keys()].map((rowId) => [rowId, checked])),
    ]));
    const confirmed = { ...content, ROW_FRESHNESS: { ...content.ROW_FRESHNESS, rows } };
    const daily = await send({ action: "publish", baseVersionId: 1, content: confirmed }, { now: at(24) });
    expect(daily).toMatchObject({ status: 201, body: { versionId: 2, kind: "daily", summary: { changedFacts: 0 } } });
  });

  it("serves a validly signed catalog with no catalog-wide permit", async () => {
    await release();
    const response = await read();
    expect(response.status).toBe(200);
    const envelope = await response.json();
    expect(await verifyCatalogEnvelopeSignature(envelope, { pinnedKeys })).toMatchObject({ valid: true });
    expect(envelope).not.toHaveProperty("RECORD_CURRENTNESS");
    expect((await read({ "If-None-Match": response.headers.get("ETag") })).status).toBe(304);
  });

  it("leaves the older path in charge before anything is published", async () => {
    expect((await read()).status).toBe(503);
    expect(await loadCatalogPipelineStatus(env)).toBeNull();
  });
});

describe("daily updates", () => {
  const publish = (content, hours, extra = {}) =>
    send({ action: "publish", baseVersionId: 1, content, ...extra }, { now: at(hours) });

  it("publishes a run that only advances checked dates", async () => {
    await release();
    const result = await publish(next(24), 24);
    expect(result).toMatchObject({ status: 201, body: { versionId: 2, kind: "daily" } });
    expect(result.body.summary).toMatchObject({ changedRows: [], addedRows: [], changedFacts: 0 });
  });

  it("publishes a reviewed change and refuses the same change without a review", async () => {
    await release();
    const content = next(24, (c) => { c.PUBLIC_WELCOME_BONUSES[0].rewardAmount = 70000; });
    const held = await publish(content, 24);
    expect(held.status).toBe(422);
    expect(held.body.errors).toEqual(["changed_row_unreviewed:PUBLIC_WELCOME_BONUSES:bonus:chase-a"]);
    expect((await publish(content, 24, { reviews: [chaseReview(content)] })).status).toBe(201);
  });

  it("accepts an approval only for the exact row, its own website and every changed fact", async () => {
    await release();
    const content = next(24, (c) => { Object.assign(c.PUBLIC_WELCOME_BONUSES[0], { rewardAmount: 70000, spendRequired: 5000 }); });
    const other = next(24, (c) => { Object.assign(c.PUBLIC_WELCOME_BONUSES[0], { rewardAmount: 75000, spendRequired: 5000 }); });
    const refused = [
      chaseReview(other), chaseReview(content, { rowHash: undefined }),
      chaseReview(content, { facts: ["rewardAmount"] }), chaseReview(content, { facts: [] }),
      chaseReview(content, { sourceUrl: "https://www.citi.com/a" }),
    ];
    for (const approval of refused) {
      const held = await publish(content, 24, { reviews: [approval] });
      expect(held.body.errors).toEqual(["changed_row_unreviewed:PUBLIC_WELCOME_BONUSES:bonus:chase-a"]);
    }
    // Setting the review date after approval does not void it.
    expect((await publish(content, 24, { reviews: [chaseReview(content, { facts: ["rewardAmount", "spendRequired"] })] })).status).toBe(201);
  });

  it("lets a page move within its own website or to the issuer's own, and nowhere else", () => {
    const amex = (n, source) => ({ ...baseContent().PUBLIC_WELCOME_BONUSES[0], id: `bonus:amex-${n}`, issuer: "American Express", cardName: `Amex ${n}`, source });
    const live = baseContent();
    live.PUBLIC_WELCOME_BONUSES.push(...[1, 2, 3].map((n) => amex(n, `https://www.americanexpress.com/${n}`)), amex("delta", "https://www.delta.com/gold"));
    live.CANCELLATION_LINKS.uber = "https://account.uber.com/membership";
    live.CANCELLATION_LINKS.copilot = "https://github.com/settings/copilot";
    const move = (section, rowId, source) => {
      const proposed = structuredClone(live);
      if (section === "CANCELLATION_LINKS") proposed[section][rowId] = source;
      else proposed[section].find((row) => row.id === rowId).source = source;
      proposed.ROW_FRESHNESS.rows[section][rowId] = at(24).toISOString();
      return evaluateCatalogUpdate(live, proposed, { now: at(24), reviews: [review(proposed, section, rowId)], trustedHosts: registeredOfficialHosts() }).errors;
    };
    expect(move("PUBLIC_WELCOME_BONUSES", "bonus:amex-delta", "https://www.americanexpress.com/delta")).toEqual([]);
    expect(move("CANCELLATION_LINKS", "uber", "https://help.uber.com/cancel")).toEqual([]);
    for (const [section, rowId, source] of [
      ["PUBLIC_WELCOME_BONUSES", "bonus:amex-delta", "https://www.citi.com/delta"],
      ["PUBLIC_WELCOME_BONUSES", "bonus:amex-1", "https://www.delta.com/one"],
      ["CANCELLATION_LINKS", "uber", "https://www.netflix.com/cancelplan"],
      ["CANCELLATION_LINKS", "copilot", "https://gist.github.com/anyone/cancel"],
    ]) expect(move(section, rowId, source)).toEqual([`website_changed:${section}:${rowId}:source`]);
  });

  const reviewedEdits = [
    ["a change over 50%", (c) => { c.PUBLIC_WELCOME_BONUSES[0].rewardAmount = 95000; }, "change_too_large"],
    ["a different website", (c) => { c.PUBLIC_WELCOME_BONUSES[0].source = "https://www.citi.com/a"; }, "website_changed"],
    ["a different product", (c) => { c.PUBLIC_WELCOME_BONUSES[0].cardName = "Card Z"; }, "identity_changed"],
    ["a number turned into text", (c) => { c.PUBLIC_WELCOME_BONUSES[0].rewardAmount = "70000"; }, "shape_changed"],
    ["a negative number", (c) => { c.PUBLIC_WELCOME_BONUSES[0].spendRequired = -1; }, "number_invalid"],
    ["a deleted row", (c) => {
      c.PUBLIC_WELCOME_BONUSES.shift(); delete c.ROW_FRESHNESS.rows.PUBLIC_WELCOME_BONUSES["bonus:chase-a"];
    }, "row_removed"],
    ["a section the job does not maintain", (c) => { c.LOYALTY_PROGRAMS[0].id = "y"; }, "section_not_automated"],
    ["a new unlisted section", (c) => { c.VALUATIONS = { CASH: 1 }; }, "section_not_automated"],
    ["a dropped section", (c) => { delete c.CANCELLATION_LINKS; delete c.ROW_FRESHNESS.rows.CANCELLATION_LINKS; }, "section_removed"],
    ["a changed freshness window", (c) => { c.ROW_FRESHNESS.windows = { PUBLIC_WELCOME_BONUSES: 3 }; }, "freshness_windows_changed"],
    ["a window longer than the maximum", (c) => { c.ROW_FRESHNESS.windows = { PUBLIC_WELCOME_BONUSES: 8 }; }, "row_freshness_window_invalid"],
    ["an unknown freshness setting", (c) => { c.ROW_FRESHNESS.extra = 1; }, "row_freshness_field_unknown"],
    ["an unknown freshness section", (c) => { c.ROW_FRESHNESS.rows.LOYALTY_PROGRAMS = {}; }, "row_freshness_section_invalid"],
    ["a section with a limit but no row checks", (c) => { c.ROW_FRESHNESS.rows.PUBLIC_OFFERS = {}; }, "row_freshness_section_invalid"],
    ["a point value the catalog does not carry", (c) => { c.ROW_FRESHNESS.rows.VALUATIONS = { CASH: at(24).toISOString() }; }, "row_freshness_section_invalid"],
    ["a checked date in the future", (c) => {
      c.ROW_FRESHNESS.rows.PUBLIC_WELCOME_BONUSES["bonus:citi-b"] = at(48).toISOString();
    }, "row_freshness_time_future"],
    ["a checked date moved back", (c) => {
      c.ROW_FRESHNESS.rows.PUBLIC_WELCOME_BONUSES["bonus:citi-b"] = at(-1).toISOString();
    }, "checked_date_moved_back"],
  ];
  it("lets the job confirm a point value but never change one", async () => {
    const live = { ...baseContent(), VALUATIONS: { CHASE_UR: 1.5 } };
    const proposed = structuredClone(live);
    proposed.ROW_FRESHNESS.rows.VALUATIONS = { CHASE_UR: at(24).toISOString() };
    const evaluate = () => evaluateCatalogUpdate(live, proposed, { now: at(24) }).errors;
    expect(evaluate()).toEqual([]);
    proposed.VALUATIONS.CHASE_UR = 1.6;
    expect(evaluate()).toEqual(["section_not_automated:VALUATIONS"]);
    proposed.VALUATIONS.CHASE_UR = 1.5;
    proposed.ROW_FRESHNESS.rows.VALUATIONS.CHASE_UR = at(-72).toISOString();
    expect(evaluate()).toEqual(["checked_date_not_recent:VALUATIONS:CHASE_UR"]);
  });

  it.each(reviewedEdits)("holds %s even when reviewed", async (_name, edit, code) => {
    await release();
    const content = next(24, edit);
    const result = await publish(content, 24, { reviews: [chaseReview(content)] });
    expect(result.status).toBe(422);
    expect(result.body.errors.some((error) => error.startsWith(code))).toBe(true);
    expect((await loadCatalogPipelineStatus(env, { now: at(24) })).versionId).toBe(1);
  });

  it.each([
    ["on a website already in use", "https://creditcards.chase.com/c", null],
    ["on a website never used before", "https://cards.example.com/c", "new_website"],
    ["that is not a plain https link", "http://creditcards.chase.com/c", "new_website"],
  ])("lets a card without an official page gain one only %s", async (_name, source, code) => {
    const withUnsourced = (hours, link) => {
      const content = next(hours);
      content.REWARDS_CATALOG["Card C"] = { currency: "CASH", "catch-all": 2, ...(link ? { source: link } : {}) };
      if (link) content.ROW_FRESHNESS.rows.REWARDS_CATALOG["Card C"] = at(hours).toISOString();
      return content;
    };
    const first = withUnsourced(0);
    env.CATALOG_PIPELINE_RELEASE_HASH = await catalogSourceCanonicalHash(first);
    expect((await send({ action: "publish", baseVersionId: 0, content: first })).status).toBe(201);
    const content = withUnsourced(24, source);
    const unreviewed = await publish(content, 24);
    expect(unreviewed.status).toBe(422);
    const result = await publish(content, 24, { reviews: [review(content, "REWARDS_CATALOG", "Card C")] });
    if (code) {
      expect(result.status).toBe(422);
      expect(result.body.errors.some((error) => error.startsWith(code))).toBe(true);
    } else expect(result.status).toBe(201);
  });

  it("holds more than 15 changed facts, including when split across publishes in a day", async () => {
    const wide = (hours, cents) => {
      const content = next(hours);
      content.REWARDS_CATALOG["Card A"] = { ...content.REWARDS_CATALOG["Card A"],
        ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`category_${i}`, i < cents ? 2.1 : 2])) };
      return content;
    };
    const first = wide(0, 0);
    env.CATALOG_PIPELINE_RELEASE_HASH = await catalogSourceCanonicalHash(first);
    await send({ action: "publish", baseVersionId: 0, content: first });
    const sendWide = (hours, count, baseVersionId) => {
      const content = wide(hours, count);
      return send({ action: "publish", baseVersionId, content, reviews: [review(content, "REWARDS_CATALOG", "Card A")] }, { now: at(hours) });
    };
    expect((await sendWide(24, 16, 1)).body.errors).toContain("too_many_changed_facts:16");
    expect((await sendWide(24, 10, 1)).status).toBe(201);
    for (const hours of [25, 45, 47.9]) {
      expect((await sendWide(hours, 16, 2)).body.errors).toEqual(["daily_changed_facts_exceeded:16"]);
    }
    expect((await sendWide(48.1, 16, 2)).status).toBe(201);
  });

  it("counts every publish in the day, not only the latest ones", async () => {
    await release();
    const insert = env.DB.database.prepare("INSERT INTO catalog_versions (version_id, catalog_version, kind, content_hash, changed_facts, "
      + "added_rows, summary_json, payload_json, published_at) SELECT ?, ?, 'daily', content_hash, ?, 0, '{}', payload_json, ? FROM catalog_versions WHERE version_id = 1");
    for (let id = 2; id <= 80; id += 1) insert.run(id, `v${id}`, id === 2 ? 15 : 0, new Date(at(20).getTime() + id * 1000).toISOString());
    const content = next(24, (c) => { c.PUBLIC_WELCOME_BONUSES[0].rewardAmount = 70000; });
    const result = await send({ action: "publish", baseVersionId: 80, content, reviews: [chaseReview(content)] }, { now: at(24) });
    expect(result.body.errors).toEqual(["daily_changed_facts_exceeded:16"]);
  });

  it("counts each fact inside lists and blocks, and limits the numbers there too", () => {
    const live = baseContent();
    Object.assign(live.REWARDS_CATALOG["Card A"], { bonusRules: [{ categories: ["gas"], rate: 3 }, { categories: ["dining"], rate: 2 }],
      rotatingCalendar: { "2026-Q4": { categories: ["gas"], cap: 1500, verifiedAt: "2026-10-01" } } });
    const evaluate = (edit) => {
      const proposed = structuredClone(live);
      edit(proposed.REWARDS_CATALOG["Card A"]);
      proposed.ROW_FRESHNESS.rows.REWARDS_CATALOG["Card A"] = at(24).toISOString();
      return evaluateCatalogUpdate(live, proposed, { now: at(24), reviews: [review(proposed, "REWARDS_CATALOG", "Card A")] });
    };
    expect(evaluate((row) => { row.bonusRules[0].categories = ["groceries", "travel"]; row.bonusRules[1].rate = 2.5; }))
      .toMatchObject({ errors: [], summary: { changedFacts: 4 } });
    expect(evaluate((row) => { row.bonusRules[0].rate = 9; }).errors).toEqual(["change_too_large:REWARDS_CATALOG:Card A:bonusRules.0.rate"]);
    expect(evaluate((row) => { row.rotatingCalendar["2026-Q4"].cap = 15000; }).errors).toHaveLength(1);
    expect(evaluate((row) => { row.bonusRules.push({ categories: ["x"], rate: 5 }); }).summary.changedFacts).toBeGreaterThan(1);
    expect(evaluate((row) => { row.rotatingCalendar["2027-Q1"] = { categories: ["a", "b", "c"], cap: 1500 }; }))
      .toMatchObject({ errors: [], summary: { changedFacts: 4 } });
  });

  it("lets only one of two publishers that started from the same version succeed", async () => {
    await release();
    expect((await publish(next(24), 24)).status).toBe(201);
    expect(await publish(next(24), 24)).toMatchObject({ status: 409, body: { liveVersionId: 2 } });
  });

  it("lets only one publisher win when both have already read the same live version", async () => {
    await release();
    const prepare = env.DB.prepare.bind(env.DB);
    let arrived = 0;
    let open;
    const both = new Promise((resolve) => { open = resolve; });
    env.DB.prepare = (sql) => {
      const statement = prepare(sql);
      if (!sql.startsWith("INSERT OR IGNORE INTO catalog_versions")) return statement;
      const run = statement.run;
      // Neither may insert until both have passed every earlier check.
      statement.run = async () => { arrived += 1; if (arrived === 2) open(); await both; return run(); };
      return statement;
    };
    const results = await Promise.all([publish(next(24), 24), publish(next(24), 24)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect((await loadCatalogPipelineStatus(env, { now: at(24) })).versionId).toBe(2);
  });

  it("removes an offer after its end date without a review", async () => {
    const content = baseContent();
    content.PUBLIC_WELCOME_BONUSES[0].endsAt = "2026-12-26";
    env.CATALOG_PIPELINE_RELEASE_HASH = await catalogSourceCanonicalHash(content);
    await send({ action: "publish", baseVersionId: 0, content });
    const result = await publish(next(24, (c) => {
      c.PUBLIC_WELCOME_BONUSES.shift(); delete c.ROW_FRESHNESS.rows.PUBLIC_WELCOME_BONUSES["bonus:chase-a"];
    }), 24);
    expect(result.status).toBe(201);
    expect(result.body.summary.removedRows).toEqual(["PUBLIC_WELCOME_BONUSES:bonus:chase-a"]);
  });
});

describe("new rows", () => {
  const bonus = (index, source) => ({ id: `bonus:new-${index}`, issuer: "Chase", cardName: `New ${index}`,
    title: "New bonus", rewardAmount: 500, rewardCurrency: "CASH", spendRequired: 3000, spendWindowDays: 90,
    verifiedAt: "2026-12-27", source, cardMatchers: [{ issuer: "Chase", names: [`New ${index}`] }], notes: "n" });
  async function add(rows, { reviewed = true, links = {} } = {}) {
    await release();
    const content = next(24, (c) => {
      for (const row of rows) {
        c.PUBLIC_WELCOME_BONUSES.push(row);
        c.ROW_FRESHNESS.rows.PUBLIC_WELCOME_BONUSES[row.id] = at(24).toISOString();
      }
      for (const [name, link] of Object.entries(links)) {
        c.CANCELLATION_LINKS[name] = link;
        c.ROW_FRESHNESS.rows.CANCELLATION_LINKS[name] = at(24).toISOString();
      }
    });
    const reviews = reviewed ? [
      ...rows.map((row) => review(content, "PUBLIC_WELCOME_BONUSES", row.id)),
      ...Object.keys(links).map((name) => review(content, "CANCELLATION_LINKS", name)),
    ] : [];
    return send({ action: "publish", baseVersionId: 1, content, reviews }, { now: at(24) });
  }

  it("adds a reviewed bonus and a cancellation link on official websites", async () => {
    const result = await add([bonus(1, "https://creditcards.chase.com/new")], { links: { spotify: "https://www.spotify.com/account" } });
    expect(result.status).toBe(201);
    expect(result.body.summary.addedRows).toHaveLength(2);
  });

  it.each([
    ["an unreviewed row", "https://creditcards.chase.com/new", { reviewed: false }, "new_row_unreviewed"],
    ["a website never used before", "https://best-card-deals.example/new", {}, "new_website"],
    ["a lookalike website", "https://creditcards.chase.com.example.net/new", {}, "new_website"],
    ["a page on a site that hosts other people's pages", "https://chase.wordpress.com/new", {}, "new_website"],
    ["a link that is not https", "http://creditcards.chase.com/new", {}, "new_website"],
  ])("holds %s", async (_name, source, options, code) => {
    const result = await add([bonus(1, source)], options);
    expect(result.status).toBe(422);
    expect(result.body.errors.some((error) => error.startsWith(code))).toBe(true);
  });

  it("holds a run with more than 10 new rows", async () => {
    const result = await add(Array.from({ length: 11 }, (_, i) => bonus(i, "https://creditcards.chase.com/new")));
    expect(result.body.errors).toContain("too_many_new_rows:11");
  });

  it("trusts registered company domains but not sites that host other people's pages", () => {
    const hosts = registeredOfficialHosts();
    expect(hosts.has("netflix.com")).toBe(true);
    for (const host of ["medium.com", "github.com", "wordpress.com", "google.com", "notion.so"]) expect(hosts.has(host)).toBe(false);
  });

  it("does not trust such a site just because a live row already links to it", async () => {
    const { content } = await buildDailyCatalogStart();
    expect(catalogLinkHosts(content).has("github.com")).toBe(true);
    for (const host of ["github.com", "medium.com", "www.notion.so"]) {
      const proposed = structuredClone(content);
      proposed.CANCELLATION_LINKS["some new app"] = `https://${host}/anyone/cancel`;
      proposed.ROW_FRESHNESS.rows.CANCELLATION_LINKS["some new app"] = at(24).toISOString();
      expect(evaluateCatalogUpdate(content, proposed, { now: at(24), trustedHosts: registeredOfficialHosts(),
        reviews: [review(proposed, "CANCELLATION_LINKS", "some new app")] }).errors).toEqual(["new_website:CANCELLATION_LINKS:some new app"]);
    }
  });
});

describe("rollback", () => {
  it("restores older content as a newer version, keeps history, and alerts once", async () => {
    await release();
    const original = await (await read()).json();
    const changed = next(24, (c) => { c.PUBLIC_WELCOME_BONUSES[0].rewardAmount = 70000; });
    await send({ action: "publish", baseVersionId: 1, reviews: [chaseReview(changed)], content: changed }, { now: at(24) });
    const result = await send({ action: "rollback", baseVersionId: 2, restoreVersionId: 1, reason: "read-back mismatch" }, { now: at(24) });
    expect(result).toMatchObject({ status: 201, body: { versionId: 3, restoredFrom: 1, alertSent: true } });
    const live = await (await read()).json();
    expect(live.PUBLIC_WELCOME_BONUSES).toEqual(original.PUBLIC_WELCOME_BONUSES);
    // The app only accepts a later date than the version it already applied.
    expect(Date.parse(live.reviewedAt)).toBeGreaterThan(at(24).getTime());
    expect(await verifyCatalogEnvelopeSignature(live, { pinnedKeys })).toMatchObject({ valid: true });
    await monitorCatalogPipeline(env, { now: at(25), sendAlert });
    expect(sendAlert).toHaveBeenCalledTimes(1);
    expect(env.DB.database.prepare("SELECT COUNT(*) AS n FROM catalog_versions").get().n).toBe(3);
    expect(() => env.DB.database.exec("DELETE FROM catalog_versions")).toThrow(/append-only/);
  });

  it.each([0, 1, 9, "x"])("refuses %s as a target when version 1 is live", async (restoreVersionId) => {
    await release();
    expect((await send({ action: "rollback", baseVersionId: 1, restoreVersionId })).status).toBe(400);
  });
});

describe("late runs", () => {
  it("alerts once a day after 48 hours, keeps serving, and does not count a rollback as a run", async () => {
    await release();
    const { body } = await send({ action: "publish", baseVersionId: 1, content: next(1) }, { now: at(1) });
    expect((await send({ action: "complete", baseVersionId: 2, contentHash: body.contentHash }, { now: at(1) })).status).toBe(200);
    await send({ action: "rollback", baseVersionId: 2, restoreVersionId: 1, reason: "test" }, { now: at(40) });
    sendAlert.mockClear();
    expect((await monitorCatalogPipeline(env, { now: at(48), sendAlert })).overdue).toBe(false);
    expect(sendAlert).not.toHaveBeenCalled();
    expect((await monitorCatalogPipeline(env, { now: at(50), sendAlert })).overdue).toBe(true);
    await monitorCatalogPipeline(env, { now: at(51), sendAlert });
    expect(sendAlert).toHaveBeenCalledTimes(1);
    await monitorCatalogPipeline(env, { now: at(75), sendAlert });
    expect(sendAlert).toHaveBeenCalledTimes(2);
    expect((await read()).status).toBe(200);
  });

  it("does not count a publish whose run never finished", async () => {
    await release();
    const { body } = await send({ action: "publish", baseVersionId: 1, content: next(40) }, { now: at(40) });
    expect(await loadCatalogPipelineStatus(env, { now: at(50) })).toMatchObject({ versionId: 2, lastRunAt: at(0).toISOString(), overdue: true });
    expect((await send({ action: "complete", baseVersionId: 2, contentHash: "b".repeat(64) }, { now: at(50) })).status).toBe(409);
    expect((await send({ action: "complete", baseVersionId: 1, contentHash: body.contentHash }, { now: at(50) })).status).toBe(409);
    expect((await send({ action: "complete", baseVersionId: 2, contentHash: body.contentHash }, { now: at(50) })).status).toBe(200);
    expect((await loadCatalogPipelineStatus(env, { now: at(50) })).overdue).toBe(false);
  });

  it("reports a database that cannot answer instead of treating it as empty", async () => {
    await release();
    env.DB = { prepare() { throw new Error("D1_ERROR: internal error"); } };
    expect(await loadCatalogPipelineStatus(env, { now: at(1) })).toEqual({ unavailable: true, error: new Error("D1_ERROR: internal error") });
    expect(await monitorCatalogPipeline(env, { now: at(1), sendAlert })).toMatchObject({ ok: false, unavailable: true });
    expect(sendAlert.mock.calls[0][1]).toMatch(/database cannot be read/);
    const served = await read();
    expect([served.status, served.headers.get("Cache-Control")]).toEqual([503, "no-store"]);
    const health = await handleHealthRoute({ env, cors: {}, buildHeaders, DEFAULTS: { openai: "m" } });
    expect(await health.json()).toMatchObject({ status: "degraded", catalogServingReady: false });
    // Before the first deploy the tables do not exist, and the older path still answers.
    env.DB = { prepare() { throw new Error("D1_ERROR: no such table: catalog_versions: SQLITE_ERROR"); } };
    expect(await loadCatalogPipelineStatus(env)).toBeNull();
  });

  it("retries an alert that was not delivered", async () => {
    await release();
    sendAlert.mockResolvedValueOnce({ ok: false, error: "down" });
    expect((await monitorCatalogPipeline(env, { now: at(50), sendAlert })).ok).toBe(false);
    expect((await monitorCatalogPipeline(env, { now: at(51), sendAlert })).ok).toBe(true);
  });

  it("marks a drill as a drill and leaves the real alert unsent", async () => {
    await release();
    const result = await send({ action: "drill-overdue" }, { now: at(1) });
    expect(result.status).toBe(200);
    expect(sendAlert.mock.calls[0][1]).toMatch(/^DRILL: /);
    await monitorCatalogPipeline(env, { now: at(50), sendAlert });
    expect(sendAlert.mock.calls[1][1]).toMatch(/^Daily catalog check is late/);
  });
});

describe("schedule and health", () => {
  it("retires the older watchdog only once the daily catalog exists", async () => {
    const monitorCatalogControl = vi.fn(async () => ({ ok: true, pendingAlertCount: 0 }));
    await runCatalogControlScheduled({ cron: "17 * * * *" }, env, { monitorCatalogControl });
    expect(monitorCatalogControl).toHaveBeenCalledTimes(1);
    await release();
    const result = await runCatalogControlScheduled({ cron: "17 * * * *" }, env, { monitorCatalogControl,
      monitorCatalogPipeline: (target) => monitorCatalogPipeline(target, { now: at(1), sendAlert }) });
    expect(monitorCatalogControl).toHaveBeenCalledTimes(1);
    expect(result.pipeline).toMatchObject({ ok: true, overdue: false, versionId: 1 });
  });

  it("fails visibly when an alert is not delivered or the database cannot answer, after its maintenance", async () => {
    await release();
    const workerLog = vi.fn();
    const purgeExpiredAuditLogs = vi.fn(async () => 0);
    const hourly = (hours) => runCatalogControlScheduled({ cron: "0 4 * * *" }, env, { workerLog, purgeExpiredAuditLogs,
      monitorCatalogPipeline: (target) => monitorCatalogPipeline(target, { now: at(hours), sendAlert }) });
    sendAlert.mockResolvedValueOnce({ ok: false, error: "down" });
    await expect(hourly(50)).rejects.toThrow("catalog_control_alert_delivery_pending");
    expect(purgeExpiredAuditLogs).toHaveBeenCalledTimes(1);
    await expect(hourly(51)).resolves.toMatchObject({ pipeline: { ok: true, overdue: true } });
    env.DB = { prepare() { throw new Error("D1_ERROR: internal error"); } };
    await expect(hourly(52)).rejects.toThrow("D1_ERROR: internal error");
    expect(workerLog.mock.calls.filter(([, level]) => level === "error")).toHaveLength(2);
  });

  it("reports the daily catalog in /health", async () => {
    await release();
    const response = await handleHealthRoute({ env, cors: {}, buildHeaders, DEFAULTS: { openai: "m" },
      getCatalogControlReadiness: async () => ({ ready: false }) });
    expect(await response.json()).toMatchObject({ catalogServingReady: true, catalogVersionId: 1 });
  });
});
