import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { verifyCatalogEnvelopeSignature } from "../../../shared/catalogEnvelopeSignature.js";
import { automatedCatalogSections, catalogSectionRows } from "../../../shared/catalogRowFreshness.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { evaluateCatalogUpdate } from "../../../shared/catalogUpdateRules.js";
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

const review = (section, rowId, sourceUrl) => ({
  section, rowId, approved: true, quote: "Earn 70,000 bonus points", pageHash: "a".repeat(64), sourceUrl,
});
const chaseReview = review("PUBLIC_WELCOME_BONUSES", "bonus:chase-a", "https://creditcards.chase.com/a");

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
    expect(content.ROW_FRESHNESS.rows).toEqual({});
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
    expect((await publish(content, 24, { reviews: [chaseReview] })).status).toBe(201);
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
    const result = await publish(next(24, edit), 24, { reviews: [chaseReview] });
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
    const result = await publish(content, 24, { reviews: [review("REWARDS_CATALOG", "Card C", source)] });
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
    const reviews = [review("REWARDS_CATALOG", "Card A", "https://creditcards.chase.com/a")];
    expect((await publish(wide(24, 16), 24, { reviews })).body.errors).toContain("too_many_changed_facts:16");
    expect((await publish(wide(24, 10), 24, { reviews })).status).toBe(201);
    const again = await send({ action: "publish", baseVersionId: 2, content: wide(25, 16), reviews }, { now: at(25) });
    expect(again.body.errors).toEqual(["daily_changed_facts_exceeded:16"]);
  });

  it("lets only one of two publishers that started from the same version succeed", async () => {
    await release();
    expect((await publish(next(24), 24)).status).toBe(201);
    expect(await publish(next(24), 24)).toMatchObject({ status: 409, body: { liveVersionId: 2 } });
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
      ...rows.map((row) => review("PUBLIC_WELCOME_BONUSES", row.id, row.source)),
      ...Object.entries(links).map(([name, link]) => review("CANCELLATION_LINKS", name, link)),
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
});

describe("rollback", () => {
  it("restores older content as a newer version, keeps history, and alerts once", async () => {
    await release();
    const original = await (await read()).json();
    await send({ action: "publish", baseVersionId: 1, reviews: [chaseReview],
      content: next(24, (c) => { c.PUBLIC_WELCOME_BONUSES[0].rewardAmount = 70000; }) }, { now: at(24) });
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
    await send({ action: "publish", baseVersionId: 1, content: next(1) }, { now: at(1) });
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

  it("reports the daily catalog in /health", async () => {
    await release();
    const response = await handleHealthRoute({ env, cors: {}, buildHeaders, DEFAULTS: { openai: "m" },
      getCatalogControlReadiness: async () => ({ ready: false }) });
    expect(await response.json()).toMatchObject({ catalogServingReady: true, catalogVersionId: 1 });
  });
});
