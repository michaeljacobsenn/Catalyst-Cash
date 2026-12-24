// What the daily job may change without a person.
//
// Both sides run these rules: the Mac before it sends an update, and the Worker before it signs one.
// The Worker's run is the one that counts, so a faulty or compromised Mac job still cannot publish a
// change outside them.

import { canonicalCatalogJson } from "./catalogEnvelopeSignature.js";
import {
  ROW_FRESHNESS_KEY,
  automatedCatalogSections,
  catalogSectionRows,
  rowCheckedAt,
  validateRowFreshness,
} from "./catalogRowFreshness.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_SKEW_MS = 5 * 60 * 1000;

export const CATALOG_UPDATE_LIMITS = Object.freeze({
  changedFacts: 15,
  addedRows: 10,
  numericChangeRatio: 0.5,
});

// Bookkeeping and prose. A review date is not a fact, and notes are never counted toward the limit;
// a notes edit still needs a review.
const REVIEW_DATE_FIELDS = new Set(["lastReviewed", "verifiedAt"]);
const PROSE_FIELDS = new Set(["notes", "title"]);
// Fields that say which product a row is about. Changing one makes it a different row.
const IDENTITY_FIELDS = new Set([
  "abstract", "aliases", "cardMatchers", "cardName", "currency", "id", "issuer", "rewardCurrency", "variantOf",
]);
const LINK_FIELDS = new Set(["source"]);
// An offer can gain or lose an end date, and a card can gain a fee. Anything else keeps its shape.
const OPTIONAL_FIELDS = new Set(["annualFee", "endsAt", "endsAtInstant", "limitedTime", "startsAt"]);
const QUARTER_PATH = /^rotatingCalendar\.\d{4}-Q[1-4](?:\.|$)/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function same(left, right) {
  return left === right || (left !== undefined && right !== undefined
    && canonicalCatalogJson(left) === canonicalCatalogJson(right));
}

/** The lowercase host of a plain https link, or null. */
export function officialLinkHost(value) {
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port
      ? url.hostname.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

// Sites that publish other people's pages. A page there proves nothing about the company, so they are
// never trusted for a new row, whoever already links to them.
const SHARED_SITES = new Set([
  "blogger.com", "blogspot.com", "discord.gg", "facebook.com", "github.com", "github.io", "gitlab.com", "google.com",
  "linkedin.com", "medium.com", "myshopify.com", "notion.com", "notion.site", "notion.so", "reddit.com", "shopify.com",
  "squarespace.com", "substack.com", "tumblr.com", "webflow.com", "webflow.io", "weebly.com", "wix.com", "wixsite.com",
  "wordpress.com", "x.com", "youtube.com", "zendesk.com",
]);
const COUNTRY_SECOND_LEVEL = new Set(["ac", "co", "com", "gov", "net", "org"]);

/** The registrable part of a host: help.example.com and www.example.com are both example.com. */
function siteOf(host) {
  const labels = host.split(".");
  const size = labels.at(-1).length === 2 && COUNTRY_SECOND_LEVEL.has(labels.at(-2)) ? 3 : 2;
  return labels.slice(-size).join(".");
}

export function isSharedPublishingHost(host) {
  return SHARED_SITES.has(siteOf(host));
}

/** Two hosts run by the same company. On a shared site only the exact host counts. */
export function sameOfficialSite(left, right) {
  if (!left || !right) return false;
  return left === right || (!isSharedPublishingHost(left) && siteOf(left) === siteOf(right));
}

function withoutWww(host) {
  return host.startsWith("www.") ? host.slice(4) : host;
}

function hostIsTrusted(host, trustedHosts) {
  if (!host || isSharedPublishingHost(host)) return false;
  const labels = host.split(".");
  // Exact host or a subdomain of a trusted one; never a bare public suffix.
  for (let index = 0; index <= labels.length - 2; index += 1) {
    if (trustedHosts.has(labels.slice(index).join("."))) return true;
  }
  return false;
}

function rowLink(section, row) {
  return section === "CANCELLATION_LINKS" ? row : row?.source;
}

/** Every official host the governed catalog already relies on. */
export function catalogLinkHosts(catalog) {
  const hosts = new Set();
  for (const section of automatedCatalogSections()) {
    for (const row of (catalogSectionRows(section, catalog?.[section]) || new Map()).values()) {
      const host = officialLinkHost(rowLink(section, row));
      if (host) hosts.add(withoutWww(host));
    }
  }
  return hosts;
}

const isScalar = (value) => value === null || typeof value !== "object";

function leafChanges(before, after, path = "") {
  if (same(before, after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    // A list of names: each one added or dropped is a change. A list of rules is compared rule by rule.
    if ([...before, ...after].every(isScalar)) {
      const moved = [...before.filter((value) => !after.includes(value)), ...after.filter((value) => !before.includes(value))];
      return (moved.length > 0 ? moved : [null]).map((value) => ({ path, before, after, listed: value }));
    }
    if (before.length === after.length) return before.flatMap((value, index) => leafChanges(value, after[index], `${path}.${index}`));
  }
  if (isPlainObject(before) && isPlainObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
      .flatMap((key) => leafChanges(before[key], after[key], path ? `${path}.${key}` : key));
  }
  return [{ path, before, after }];
}

/** How many separate facts a value holds, so a new block of facts cannot count as one change. */
function leafCount(value) {
  if (value === undefined) return 0;
  if (isScalar(value)) return 1;
  return Object.entries(value).filter(([key]) => !REVIEW_DATE_FIELDS.has(key) && !PROSE_FIELDS.has(key))
    .reduce((sum, [, child]) => sum + leafCount(child), 0);
}

function leafError(change, { trustedHosts, issuerSites }) {
  const { path, before, after } = change;
  const field = path.split(".").at(-1);
  const root = path.split(".")[0];
  if (REVIEW_DATE_FIELDS.has(field)) return null;
  if (IDENTITY_FIELDS.has(root)) return "identity_changed";
  // A coming quarter is announced as a whole. A recorded number inside one is still a number.
  if (QUARTER_PATH.test(path) && typeof before !== "number") return null;
  // A row that never had an official page may gain one, on a website already in use.
  if (path === "source" && before === undefined) {
    return hostIsTrusted(officialLinkHost(after), trustedHosts) ? null : "new_website";
  }
  if (before === undefined || after === undefined) return OPTIONAL_FIELDS.has(root) ? null : "shape_changed";
  if (typeof before !== typeof after || Array.isArray(before) !== Array.isArray(after)) return "shape_changed";
  // A page may move within the company's own site, or to the card issuer's own site.
  if (LINK_FIELDS.has(field)) {
    const host = officialLinkHost(after);
    return sameOfficialSite(officialLinkHost(before), host) || (host && hostIsTrusted(host, trustedHosts) && issuerSites.has(siteOf(host)))
      ? null : "website_changed";
  }
  if (typeof before === "number") {
    if (!Number.isFinite(after) || after < 0) return "number_invalid";
    if (before === 0 || Math.abs(after - before) / Math.abs(before) > CATALOG_UPDATE_LIMITS.numericChangeRatio) {
      return "change_too_large";
    }
  }
  return null;
}

function factCount(changes) {
  return changes.filter(({ path }) => {
    const field = path.split(".").at(-1);
    return !REVIEW_DATE_FIELDS.has(field) && !PROSE_FIELDS.has(field);
  }).reduce((sum, change) => sum + ("listed" in change ? 1 : Math.max(1, leafCount(change.before), leafCount(change.after))), 0);
}

function boundedNumber(value, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
}

function shortText(value, max) {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= max;
}

/** The least a brand new row must contain. The app's own validators check the rest. */
function newRowShapeValid(section, rowId, row) {
  if (section === "CANCELLATION_LINKS") return /^[a-z0-9][a-z0-9 .&+'’!-]{0,79}$/.test(rowId);
  if (!isPlainObject(row)) return false;
  if (section === "REWARDS_CATALOG") {
    return shortText(rowId, 120) && shortText(row.currency, 40) && boundedNumber(row["catch-all"], 20)
      && (row.annualFee === undefined || boundedNumber(row.annualFee, 5000));
  }
  return shortText(row.id, 160) && shortText(row.issuer, 80) && shortText(row.cardName, 120)
    && shortText(row.title, 200) && Array.isArray(row.cardMatchers) && row.cardMatchers.length > 0
    && (section !== "PUBLIC_WELCOME_BONUSES" || (boundedNumber(row.rewardAmount, 1_000_000)
      && row.rewardAmount > 0 && shortText(row.rewardCurrency, 40)
      && boundedNumber(row.spendRequired, 1_000_000) && boundedNumber(row.spendWindowDays, 730)));
}

function offerHasEnded(row, now) {
  const end = row?.endsAtInstant || (row?.endsAt ? `${row.endsAt}T23:59:59.999Z` : "");
  const endMs = Date.parse(end);
  return Number.isFinite(endMs) && endMs < now;
}

function withoutReviewDates(value) {
  if (Array.isArray(value)) return value.map(withoutReviewDates);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !REVIEW_DATE_FIELDS.has(key))
    .map(([key, child]) => [key, withoutReviewDates(child)]));
}

/** Identifies exactly what a reviewer approved. Review dates are left out because they are set afterwards. */
export function reviewedRowHash(row) {
  return hashCatalogValueSync(withoutReviewDates(row));
}

const plainAddress = (value) => String(value || "").split(/[?#]/)[0].replace(/\/+$/, "");

/** Whether an approval is for this very row, read on this row's own official site, and covers every change. */
function reviewCovers(review, section, row, changes) {
  if (!review || review.rowHash !== reviewedRowHash(row)) return false;
  const link = rowLink(section, row);
  if (!sameOfficialSite(officialLinkHost(review.sourceUrl), officialLinkHost(link))) return false;
  const facts = Array.isArray(review.facts) ? review.facts.filter((path) => typeof path === "string" && path) : [];
  if (facts.length === 0) return false;
  return changes.every(({ path }) => {
    const field = path.split(".").at(-1);
    if (PROSE_FIELDS.has(field)) return true;
    // A changed address is proved by having been read there.
    if (path === "source") return plainAddress(review.sourceUrl) === plainAddress(link);
    return facts.some((fact) => fact === path || path.startsWith(`${fact}.`) || fact.startsWith(`${path}.`));
  });
}

/** For each issuer, the sites at least three of its live offers cite: its own, not a partner's. */
function issuerSiteIndex(live) {
  const counts = new Map();
  const cards = new Map();
  for (const section of ["PUBLIC_CARD_INCENTIVES", "PUBLIC_WELCOME_BONUSES"]) {
    for (const row of Array.isArray(live[section]) ? live[section] : []) {
      const host = officialLinkHost(row?.source);
      if (!host || !row.issuer) continue;
      const sites = counts.get(row.issuer) || new Map();
      sites.set(siteOf(host), (sites.get(siteOf(host)) || 0) + 1);
      counts.set(row.issuer, sites);
      for (const name of [row.cardName, ...(row.cardMatchers || []).flatMap((matcher) => matcher?.names || [])]) cards.set(name, row.issuer);
    }
  }
  return (section, rowId, row) => {
    const issuer = section === "REWARDS_CATALOG" ? [rowId, ...(row?.aliases || [])].map((name) => cards.get(name)).find(Boolean) : row?.issuer;
    return new Set([...(counts.get(issuer) || [])].filter(([, uses]) => uses >= 3).map(([site]) => site));
  };
}

function reviewIndex(reviews) {
  const index = new Map();
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (review?.approved === true
      && typeof review.quote === "string" && review.quote.trim().length >= 8 && review.quote.length <= 1000
      && /^[a-f0-9]{64}$/.test(review.pageHash || "")
      && officialLinkHost(review.sourceUrl)) {
      index.set(JSON.stringify([review.section, review.rowId]), review);
    }
  }
  return index;
}

/**
 * Compare a proposed catalog with the live one.
 *
 * `trustedHosts` extends the hosts the live catalog already uses, for new rows only. Returns every
 * rule the update breaks, plus what it would change.
 */
export function evaluateCatalogUpdate(live, proposed, options = {}) {
  const now = options.now instanceof Date ? options.now.getTime() : Date.now();
  const errors = validateRowFreshness(proposed, { now, strict: true });
  const sections = automatedCatalogSections();
  const automated = new Set([...sections, ROW_FRESHNESS_KEY]);
  const reviews = reviewIndex(options.reviews);
  const issuerSites = issuerSiteIndex(live);
  const trustedHosts = new Set([...catalogLinkHosts(live), ...(options.trustedHosts || [])]);
  const summary = { changedRows: [], addedRows: [], removedRows: [], changedFacts: 0 };
  if (errors.length > 0) return { errors, summary };

  // Windows and section switches are policy, so only a reviewed release may change them.
  if (!same(live[ROW_FRESHNESS_KEY]?.windows, proposed[ROW_FRESHNESS_KEY]?.windows)) errors.push("freshness_windows_changed");

  for (const key of new Set([...Object.keys(live), ...Object.keys(proposed)])) {
    if (!automated.has(key) && !same(live[key], proposed[key])) errors.push(`section_not_automated:${key}`);
  }

  const checkedDateErrors = (section, rowId) => {
    const was = rowCheckedAt(live[ROW_FRESHNESS_KEY], section, rowId);
    const is = rowCheckedAt(proposed[ROW_FRESHNESS_KEY], section, rowId);
    if (was && is && Date.parse(is) < Date.parse(was)) errors.push(`checked_date_moved_back:${section}:${rowId}`);
    if (is && is !== was && now - Date.parse(is) > 2 * DAY_MS) errors.push(`checked_date_not_recent:${section}:${rowId}`);
  };
  // Point values are our own estimates. The job may confirm one, never change it.
  for (const currency of Object.keys(proposed[ROW_FRESHNESS_KEY].rows.VALUATIONS || {})) checkedDateErrors("VALUATIONS", currency);

  for (const section of sections) {
    const mapped = section === "CANCELLATION_LINKS" || section === "REWARDS_CATALOG";
    const empty = mapped ? {} : [];
    if (live[section] !== undefined && proposed[section] === undefined) {
      errors.push(`section_removed:${section}`);
      continue;
    }
    const before = catalogSectionRows(section, live[section] ?? empty);
    const after = catalogSectionRows(section, proposed[section] ?? empty);
    if (!before || !after) {
      errors.push(`section_malformed:${section}`);
      continue;
    }
    const label = (rowId) => `${section}:${rowId}`;
    const recentlyChecked = (rowId) => {
      const checkedAt = rowCheckedAt(proposed[ROW_FRESHNESS_KEY], section, rowId);
      return checkedAt != null && now - Date.parse(checkedAt) <= DAY_MS;
    };
    const reviewed = (rowId, row, changes = []) => reviewCovers(reviews.get(JSON.stringify([section, rowId])), section, row, changes);

    for (const [rowId, row] of before) {
      if (after.has(rowId)) continue;
      if (section.startsWith("PUBLIC_") && offerHasEnded(row, now)) summary.removedRows.push(label(rowId));
      else errors.push(`row_removed:${label(rowId)}`);
    }
    for (const [rowId, row] of after) {
      const is = rowCheckedAt(proposed[ROW_FRESHNESS_KEY], section, rowId);
      checkedDateErrors(section, rowId);

      if (!before.has(rowId)) {
        summary.addedRows.push(label(rowId));
        const host = officialLinkHost(rowLink(section, row));
        if (!newRowShapeValid(section, rowId, row)) errors.push(`new_row_malformed:${label(rowId)}`);
        if (!hostIsTrusted(host, trustedHosts)) errors.push(`new_website:${label(rowId)}`);
        if (!recentlyChecked(rowId) || (section.startsWith("PUBLIC_") && row.verifiedAt !== is?.slice(0, 10))) {
          errors.push(`new_row_unchecked:${label(rowId)}`);
        }
        if (!reviewed(rowId, row)) errors.push(`new_row_unreviewed:${label(rowId)}`);
        continue;
      }
      const previous = before.get(rowId);
      const changes = section === "CANCELLATION_LINKS"
        ? (previous === row ? [] : [{ path: "source", before: previous, after: row }])
        : leafChanges(previous, row);
      for (const { path, after: date } of changes) {
        if (REVIEW_DATE_FIELDS.has(path.split(".").at(-1)) && date !== undefined && date !== is?.slice(0, 10)) {
          errors.push(`review_date_without_check:${label(rowId)}:${path}`);
        }
      }
      const material = changes.filter(({ path }) => !REVIEW_DATE_FIELDS.has(path.split(".").at(-1)));
      if (material.length === 0) continue;
      summary.changedRows.push(label(rowId));
      summary.changedFacts += factCount(material);
      for (const change of material) {
        const error = leafError(change, { trustedHosts, issuerSites: issuerSites(section, rowId, previous) });
        if (error) errors.push(`${error}:${label(rowId)}:${change.path}`);
      }
      if (!recentlyChecked(rowId)) errors.push(`changed_row_unchecked:${label(rowId)}`);
      if (!reviewed(rowId, row, material)) errors.push(`changed_row_unreviewed:${label(rowId)}`);
    }
  }

  if (summary.changedFacts > CATALOG_UPDATE_LIMITS.changedFacts) {
    errors.push(`too_many_changed_facts:${summary.changedFacts}`);
  }
  if (summary.addedRows.length > CATALOG_UPDATE_LIMITS.addedRows) {
    errors.push(`too_many_new_rows:${summary.addedRows.length}`);
  }
  return { errors, summary };
}

/**
 * The daily limits apply to a day, not to one request. Sums the published changes from the last 24
 * hours with this one, so splitting a large change into several publishes does not get around them.
 */
export function dailyLimitErrors(recent, summary, now = Date.now()) {
  const inDay = recent.filter((entry) => {
    const at = Date.parse(entry.publishedAt);
    return Number.isFinite(at) && at <= now + FUTURE_SKEW_MS && now - at < DAY_MS;
  });
  const total = (field, current) => inDay.reduce((sum, entry) => sum + Number(entry[field] || 0), current);
  const errors = [];
  const facts = total("changedFacts", summary.changedFacts);
  const added = total("addedRows", summary.addedRows.length);
  if (facts > CATALOG_UPDATE_LIMITS.changedFacts) errors.push(`daily_changed_facts_exceeded:${facts}`);
  if (added > CATALOG_UPDATE_LIMITS.addedRows) errors.push(`daily_new_rows_exceeded:${added}`);
  return errors;
}
