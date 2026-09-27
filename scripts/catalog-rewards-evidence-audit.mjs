#!/usr/bin/env node

import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { isAcquisitionAccountingError } from "./acquisition-grant-ledger.mjs";
import { runRewardsEvidenceAuditConstruction } from "./rewards-evidence-audit-run.mjs";
import { historicalTargetContext } from "./rewards-evidence-target-context.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";
import {
  DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE,
  rewardsEvidenceHistoryCommitErrors,
  rewardsEvidenceHistoryWriteDurabilityErrors,
} from "./rewards-evidence-history-store.mjs";
import {
  currentRewardsParserExecution,
  resolveGovernedRewardsEvidencePolicy,
} from "./rewards-evidence-reconciliation.mjs";

import { JSDOM, VirtualConsole } from "jsdom";

import { RESTRICTED_REWARD_CURRENCIES } from "../shared/restrictedRewardPrograms.js";

import {
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
  acquireExclusiveEvidenceLock,
  decodeEvidenceBody,
  decodeNormalizedEvidenceCapture,
  encodeNormalizedEvidenceCapture,
  extractPdfTextBounded,
  isPublicNetworkAddress,
} from "./catalog-rewards-evidence-security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const CONTRACT_PATH = path.join(ROOT, "catalog/surface-contract.json");
const OBSERVATIONS_PATH = path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json");
const OBSERVATIONS_LOCK_PATH = OBSERVATIONS_PATH + ".lock";

const USER_AGENT = "CatalystCash-RewardsEvidenceAudit/2.0 (+https://catalystcash.app)";
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;
const MAX_CONCURRENCY = 6;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 4;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_HEADER_BYTES = 64 * 1024;
const MAX_PROOF_EXCERPT_CHARS = 320;
const NEARBY_CHARS = 180;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export const REWARDS_EVIDENCE_ALLOWED_HOSTS = Object.freeze([
  "americanexpress.com",
  "bankofamerica.com",
  "blockfi.com",
  "business.bankofamerica.com",
  "capitalone.com",
  "cards.barclaycardus.com",
  "chase.com",
  "citi.com",
  "creditcards.chase.com",
  "creditcards.wellsfargo.com",
  "global.americanexpress.com",
  "help.ebates.com",
  "media.chase.com",
  "nexo.com",
  "pay.amazon.com",
  "press.priceline.com",
  "support.biltrewards.com",
  "support.missionlane.com",
  "support.sofi.com",
  "usbank.com",
  "wellsfargo.com",
  "www.53.com",
  "www.ace.aaa.com",
  "www.alliantcreditunion.org",
  "www.americanexpress.com",
  "www.andrewsfcu.org",
  "www.apple.com",
  "www.applefcu.org",
  "www.bankofamerica.com",
  "www.becu.org",
  "www.bestbuy.com",
  "www.bmo.com",
  "www.capitalone.com",
  "www.card.fnbo.com",
  "www.cardbenefits.citi.com",
  "www.chase.com",
  "www.chime.com",
  "www.citi.com",
  "www.citizensbank.com",
  "www.emirates.com",
  "www.firstcitizens.com",
  "www.fnbo.com",
  "www.getevolved.com",
  "www.hollandamerica.com",
  "www.hoosier.aaa.com",
  "www.huntington.com",
  "www.key.com",
  "www.lowes.com",
  "www.menards.com",
  "www.miles-and-more.com",
  "www.missionlane.com",
  "www.mtb.com",
  "www.navyfederal.org",
  "www.onepay.com",
  "www.paypal.com",
  "www.penfed.org",
  "www.pnc.com",
  "www.princess.com",
  "www.regions.com",
  "www.santanderbank.com",
  "www.schoolsfirstfcu.org",
  "www.sofi.com",
  "www.synchrony.com",
  "www.td.com",
  "www.tractorsupply.com",
  "www.upgrade.com",
  "www.usbank.com",
  "www.verizon.com",
  "www.walgreens.com",
  "www.wayfair.com",
  "www.wellsfargo.com",
  "www.wyndhamrewardscreditcard.com",
  "x1creditcard.com",
]);

const ALLOWED_HOSTS = new Set(REWARDS_EVIDENCE_ALLOWED_HOSTS);
export const OFFICIAL_HOST_ATTESTATION_OWNERS = Object.freeze({
  reviewer: "catalog-independent-safety-net",
  approver: "catalog-maintenance-judge",
});

const REWARDS_EVIDENCE_HOST_GROUPS = Object.freeze([
  ["americanexpress.com", "global.americanexpress.com", "www.americanexpress.com"],
  ["bankofamerica.com", "business.bankofamerica.com", "www.bankofamerica.com"],
  ["capitalone.com", "www.capitalone.com"],
  ["chase.com", "creditcards.chase.com", "media.chase.com", "www.chase.com"],
  ["citi.com", "www.cardbenefits.citi.com", "www.citi.com"],
  ["creditcards.wellsfargo.com", "wellsfargo.com", "www.wellsfargo.com"],
  ["support.missionlane.com", "www.missionlane.com"],
  ["support.sofi.com", "www.sofi.com"],
  ["santanderbank.com", "www.santanderbank.com"],
  ["usbank.com", "www.usbank.com"],
  ["www.card.fnbo.com", "www.fnbo.com"],
]);

export function allowedHostsForRewardsSource(sourceUrl) {
  const sourceHost = assertAllowedRewardsEvidenceUrl(sourceUrl).hostname;
  const group = REWARDS_EVIDENCE_HOST_GROUPS.find((hosts) => hosts.includes(sourceHost));
  return [...new Set(group || [sourceHost])].sort();
}

const PROMOTED = "PROMOTED_VERIFIED";
const CANDIDATE = "EXACT_NAME_CANDIDATE_DEBT";
const UNMATCHED = "UNMATCHED_EVIDENCE_DEBT";
const VALID_FETCH_STATUSES = new Set([
  "OK",
  "ACCESS_BLOCKED",
  "BROKEN",
  "HTTP_ERROR",
  "REMOTE_ERROR",
  "NETWORK_ERROR",
  "TIMEOUT",
  "SECURITY_BLOCKED",
  "REDIRECT_LIMIT",
  "RESPONSE_TOO_LARGE",
  "UNSUPPORTED_ENCODING",
]);

const NON_RATE_NUMERIC_KEYS = new Set([
  "annualFee",
  "pointValuation",
]);

const POINT_DENOMINATION_PREFIXES = Object.freeze({
  AMEX_MR: ["membership rewards"],
  BILT: ["bilt"],
  BOFA_POINTS: ["bank of america", "rewards"],
  CHASE_UR: ["chase ultimate rewards", "ultimate rewards"],
  CITI_TYP: ["thank you", "thankyou", "thankyou rewards"],
  HILTON_HONORS: ["hilton honors", "honors"],
  HYATT_POINTS: ["hyatt", "world of hyatt"],
  IHG_POINTS: ["ihg", "ihg one rewards"],
  JETBLUE_POINTS: ["jetblue", "trueblue"],
  MARRIOTT_BONVOY: ["bonvoy", "marriott bonvoy"],
  SOUTHWEST_RR: ["rapid rewards", "southwest rapid rewards"],
  WYNDHAM: ["wyndham rewards"],
});

const MILE_DENOMINATIONS = new Set([
  "AA_AADVANTAGE",
  "ALASKA_MILES",
  "CAPITAL_ONE",
  "DELTA_SKYMILES",
  "EMIRATES_SKYWARDS",
  "FLYING_BLUE",
  "MILES_AND_MORE",
  "UNITED_MILES",
]);

const CATEGORY_ANCHORS = Object.freeze({
  amex_travel: ["american express travel", "american express travel online", "amex travel"],
  amazon: ["amazon", "amazon.com", "amazon fresh"],
  amazon_business: ["amazon business", "amazon business prime"],
  aws: ["aws", "amazon web services"],
  capital_one_travel: ["capital one travel"],
  chase_travel: ["chase travel"],
  citi_travel: ["citi travel"],
  wholefoods: ["whole foods", "whole foods market"],
  llbean: ["l.l.bean", "ll bean", "l l bean"],
  lowes: ["lowe s", "lowes"],
  hotelsdotcom: ["hotels.com", "hotels dot com"],
  tractor_supply: ["tractor supply", "tractor supply co"],
  airfrance: ["air france"],
  norwegiancruise: ["norwegian cruise line", "norwegian cruise"],
  fredmeyer: ["fred meyer"],
  frysfood: ["fry s food", "fry s"],
  harristeeter: ["harris teeter"],
  kingsoopers: ["king soopers"],
  smithsfood: ["smith s food", "smith s"],
  picknsave: ["pick n save"],
  "catch-all": ["all other purchases", "all other eligible purchases", "other purchases", "eligible purchases", "every purchase", "all purchases", "everything else", "everywhere else"],
  dining: ["dining", "restaurant", "restaurants"],
  drugstores: ["drugstore", "drugstores", "pharmacy", "pharmacies"],
  entertainment: ["entertainment"],
  gas: ["gas", "gas station", "gas stations", "fuel", "ev charging"],
  groceries: ["grocery", "groceries", "supermarket", "supermarkets"],
  "highest-spend": ["highest spend", "top eligible spend", "highest eligible spend"],
  airline: ["airline", "airlines", "flights"],
  hotel: ["hotel", "hotels"],
  home_improvement: ["home improvement"],
  rental_car: ["rental car", "rental cars", "car rental", "car rentals"],
  travel_agency: ["travel agency", "travel agencies"],
  mobileWallet: ["mobile wallet", "digital wallet"],
  office_supply: ["office supply", "office supplies"],
  online_shopping: ["online shopping", "online retail", "online purchases"],
  rotating: ["rotating category", "rotating categories", "quarterly category", "quarterly categories"],
  shipping: ["shipping"],
  streaming: ["streaming", "streaming service", "streaming services"],
  transit: ["transit", "public transit", "commuter transportation"],
  travel: ["travel", "airfare", "airline", "airlines", "flight", "flights", "hotel", "hotels"],
  utilities: ["utility", "utilities"],
  wholesale_clubs: ["wholesale club", "wholesale clubs"],
});

const PERIOD_ANCHORS = Object.freeze({
  month: ["per month", "monthly", "each month"],
  quarter: ["per quarter", "quarterly", "each quarter"],
  year: ["per year", "annual", "annually", "each year", "calendar year"],
  statement: ["per billing cycle", "billing cycle", "per statement", "statement period"],
});

const IDENTITY_STOP_WORDS = new Set([
  "american",
  "business",
  "card",
  "credit",
  "mastercard",
  "rewards",
  "signature",
  "the",
  "visa",
  "world",
]);

const PRODUCT_VARIANT_TERMS = new Set([
  "business", "elite", "flex", "infinite", "plus", "preferred", "premier", "premium",
  "reserve", "secured", "student", "unlimited",
]);

function usageError(message) {
  throw new Error(
    `${message}\nUsage: node scripts/catalog-rewards-evidence-audit.mjs `
    + "[--check | --status | --write | --replay] [--limit N] [--only TEXT] "
    + "[--cohort promoted|candidate] [--missing-only] "
    + "[--concurrency N] [--timeout-ms N]\n"
    + "       node scripts/catalog-rewards-evidence-audit.mjs --write --accounted-acquisition "
    + "--card EXACT_NAME [--card EXACT_NAME ...] --max-starts N [--timeout-ms N]",
  );
}

export function parseRewardsEvidenceAuditArgs(args) {
  const options = {
    mode: "status",
    limit: DEFAULT_LIMIT,
    only: null,
    cohort: null,
    missingOnly: false,
    concurrency: 3,
    timeoutMs: 8_000,
  };
  const seen = new Set();
  const modes = new Set();
  const cards = [];
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    // Only an accounted run's exact card allowlist repeats.
    if (seen.has(flag) && flag !== "--card") usageError(`${flag} may only be provided once`);
    seen.add(flag);
    if (flag === "--accounted-acquisition") continue;
    if (flag === "--check" || flag === "--status" || flag === "--write" || flag === "--replay") {
      modes.add(flag);
      if (modes.size > 1) usageError("--check, --status, --write, and --replay are mutually exclusive");
      options.mode = flag.slice(2);
      continue;
    }
    if (flag === "--missing-only") {
      options.missingOnly = true;
      continue;
    }
    const value = args[index + 1];
    if (value == null || value.startsWith("--")) usageError(`${flag} requires a value`);
    index += 1;
    if (flag === "--limit") options.limit = Number(value);
    else if (flag === "--only") options.only = value.trim().toLowerCase();
    else if (flag === "--cohort") options.cohort = value.trim().toLowerCase();
    else if (flag === "--concurrency") options.concurrency = Number(value);
    else if (flag === "--timeout-ms") options.timeoutMs = Number(value);
    else if (flag === "--card") cards.push(value);
    else if (flag === "--max-starts") options.maxStarts = Number(value);
    else usageError(`Unknown argument: ${flag}`);
  }
  if (seen.has("--accounted-acquisition")) {
    // D-C7-1: an exact card allowlist and an explicit start budget, one card at a time, write mode only.
    if (options.mode !== "write") usageError("--accounted-acquisition requires --write");
    for (const flag of ["--limit", "--only", "--cohort", "--missing-only"]) {
      if (seen.has(flag)) usageError(`${flag} is not accepted with --accounted-acquisition; name each --card exactly`);
    }
    if (seen.has("--concurrency") && options.concurrency !== 1) usageError("--accounted-acquisition fetches one card at a time");
    if (cards.length === 0 || new Set(cards).size !== cards.length || cards.some((card) => card.length === 0)) {
      usageError("--accounted-acquisition needs one or more distinct --card names");
    }
    if (!Number.isSafeInteger(options.maxStarts) || options.maxStarts < 1) usageError("--accounted-acquisition needs --max-starts");
    options.concurrency = 1;
    options.accountedAcquisition = { cards, maxStarts: options.maxStarts };
    delete options.maxStarts;
  } else if (cards.length > 0 || seen.has("--max-starts")) {
    usageError("--card and --max-starts belong to --accounted-acquisition");
  }
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > MAX_LIMIT) {
    usageError(`--limit must be an integer from 1 to ${MAX_LIMIT}`);
  }
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > MAX_CONCURRENCY) {
    usageError(`--concurrency must be an integer from 1 to ${MAX_CONCURRENCY}`);
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < MIN_TIMEOUT_MS || options.timeoutMs > MAX_TIMEOUT_MS) {
    usageError(`--timeout-ms must be an integer from ${MIN_TIMEOUT_MS} to ${MAX_TIMEOUT_MS}`);
  }
  if (options.only === "") usageError("--only must not be blank");
  if (options.cohort !== null && !["promoted", "candidate"].includes(options.cohort)) {
    usageError("--cohort must be promoted or candidate");
  }
  return options;
}

function sortForCanonicalJson(value) {
  if (Array.isArray(value)) return value.map(sortForCanonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, sortForCanonicalJson(nested)]),
    );
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(sortForCanonicalJson(value));
}

export function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

export function stableHash(value) {
  return sha256(canonicalJson(value));
}

function splitCamelCase(value) {
  return String(value || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_/]+/g, " ");
}

function decodeHtmlEntities(value) {
  return String(value || "")
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#([0-9]+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, " and ")
    .replace(/&quot;/gi, " ")
    .replace(/&apos;|&#39;/gi, " ")
    .replace(/&lt;/gi, " ")
    .replace(/&gt;/gi, " ");
}

export function normalizeEvidenceText(value) {
  return decodeHtmlEntities(splitCamelCase(value))
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%$.,+;|:-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function structuredHtmlEvidence(source) {
  const virtualConsole = new VirtualConsole();
  const dom = new JSDOM(source, { virtualConsole });
  try {
    const document = dom.window.document;
    const textWithBoundaries = (node) => {
      if (!node) return "";
      const walker = document.createTreeWalker(node, dom.window.NodeFilter.SHOW_TEXT);
      const parts = [];
      while (walker.nextNode()) parts.push(walker.currentNode.nodeValue || "");
      return parts.join(" ");
    };
    for (const node of document.querySelectorAll(
      "script,style,svg,template,noscript,[hidden],[aria-hidden=\"true\"],[inert],input[type=\"hidden\"]",
    )) node.remove();
    for (const node of document.querySelectorAll("[style]")) {
      const style = String(node.getAttribute("style") || "").replace(/\s+/g, "").toLowerCase();
      if (style.includes("display:none") || style.includes("visibility:hidden")) node.remove();
    }
    const fullText = normalizeEvidenceText(textWithBoundaries(document.body));
    const title = normalizeEvidenceText(document.title || "");
    const headingStack = title ? [title] : [""];
    const blocks = [];
    const seen = new Set();
    const blockSelector = "h1,h2,h3,h4,h5,h6,p,li,tr,section,article,div";
    for (const element of document.body?.querySelectorAll(blockSelector) || []) {
      const tag = element.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1));
        const heading = normalizeEvidenceText(textWithBoundaries(element));
        if (!heading) continue;
        headingStack.length = level;
        headingStack[level] = heading;
        continue;
      }
      if ((tag === "p" || tag === "div") && element.closest("li,tr") !== null) continue;
      if (tag === "section" || tag === "article" || tag === "div") {
        if (element.querySelector(blockSelector)) continue;
      }
      let blockText;
      if (tag === "tr") {
        blockText = [...element.querySelectorAll(":scope > th, :scope > td")]
          .map((cell) => textWithBoundaries(cell))
          .join(" ");
      } else {
        blockText = textWithBoundaries(element);
      }
      const normalizedBlock = normalizeEvidenceText(blockText);
      if (!normalizedBlock) continue;
      const headings = headingStack.filter(Boolean);
      const context = normalizeEvidenceText([...headings, normalizedBlock].join(" | "));
      if (context && !seen.has(context)) {
        seen.add(context);
        blocks.push({ text: context, headings });
      }
      if (blocks.length >= 2_000) break;
    }
    return {
      text: fullText,
      blocks: blocks.length > 0 ? blocks : [fullText ? { text: fullText, headings: title ? [title] : [] } : null].filter(Boolean),
    };
  } finally {
    dom.window.close();
  }
}

export function extractVisibleEvidenceText(body, contentType = "text/html", options = {}) {
  const mediaType = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (mediaType === "application/pdf") {
    const pdf = options.pdfExtractor
      ? options.pdfExtractor(body)
      : extractPdfTextBounded(body, options.pdfOptions);
    if (pdf?.status !== "OK") {
      return { status: pdf?.status || "PDF_EXTRACTION_FAILED", text: "", blocks: [], reason: pdf?.reason || "PDF_EXTRACTION_FAILED" };
    }
    return extractVisibleEvidenceText(pdf.text, "text/plain", options);
  }
  if (!["text/html", "application/xhtml+xml", "text/plain"].includes(mediaType)) {
    return { status: "UNSUPPORTED_DOCUMENT", text: "", blocks: [], reason: "Unsupported content type: " + (mediaType || "missing") };
  }
  const source = Buffer.isBuffer(body) ? body.toString("utf8") : String(body || "");
  const extracted = mediaType === "text/plain"
    ? {
        text: normalizeEvidenceText(source),
        blocks: source.split(/\n\s*\n|\n(?=[A-Z][^\n]{0,100}$)/)
          .map(normalizeEvidenceText)
          .filter(Boolean)
          .map((text) => ({ text, headings: [] })),
      }
    : structuredHtmlEvidence(source);
  if (extracted.blocks.length === 0 && extracted.text) extracted.blocks.push({ text: extracted.text, headings: [] });
  const accessBlockPattern = /\b(access denied|request blocked|verify you are human|captcha|unusual traffic|bot detection|cloudflare ray id)\b/i;
  if (accessBlockPattern.test(extracted.text)) {
    return { status: "ACCESS_BLOCKED", ...extracted, reason: "Page content indicates an access or bot challenge" };
  }
  if (extracted.text.length < 180) {
    const hasExecutableShell = /<(script|noscript)\b/i.test(source) || /enable javascript/i.test(source);
    return {
      status: hasExecutableShell ? "JS_SHELL" : "INSUFFICIENT_TEXT",
      ...extracted,
      reason: hasExecutableShell
        ? "Page is a JavaScript shell without sufficient server-rendered evidence"
        : "Page has insufficient visible text for semantic evidence",
    };
  }
  return { status: "OK", ...extracted, reason: null };
}

function categoryAnchors(category) {
  const normalized = normalizeEvidenceText(category);
  return [...new Set([
    ...(CATEGORY_ANCHORS[category] || []),
    normalized,
  ].map(normalizeEvidenceText).filter(Boolean))];
}

function numberForms(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return [];
  const raw = Number.isInteger(number) ? String(number) : String(number);
  const comma = number.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return [...new Set([raw, comma])];
}

// v6 (D5): a merchant-restricted program (an exact key of RESTRICTED_REWARD_CURRENCIES)
// is its own family. Its rate is the issuer's percentage in program units: a rate
// followed by cash wording never proves it, and no cash value or conversion exists.
// The proving block (with its headings) must name the unit in a positive statement,
// in the issuer wording reviewed from the retained product page. `afterRate` wording
// counts only directly after the matched rate ("2% in rewards"). The evaluator reads
// this table itself; a program without reviewed wording can never prove.
const RESTRICTED_DENOMINATION_WORDING = Object.freeze({
  LLBEAN_BEAN_BUCKS: Object.freeze({ inBlock: Object.freeze(["bean buck", "bean bucks"]), afterRate: Object.freeze([]) }),
  TMOBILE_REWARDS: Object.freeze({ inBlock: Object.freeze(["t-mobile rewards"]), afterRate: Object.freeze(["in rewards", "in t-mobile rewards"]) }),
});
// Cash wording anywhere in the rate's sentence, or in the proving block's heading chain,
// contradicts a merchant-restricted unit: cash, cash back, money back, rebates, statement or
// account credits, and deposits to an account. A cash advance, cash equivalent or cash-like
// transaction is a transaction type, not a reward form, so it is not cash wording.
const RESTRICTED_CASH_WORDING = new RegExp("\\b(?:"
  + "cash(?:back)?\\b(?!\\s*-?\\s*(?:advances?|equivalents?|like\\s+transactions?)\\b)"
  + "|money back\\b|rebates?\\b|statement credits?\\b"
  + "|credit(?:s|ed)? (?:to|on|toward|towards|against) (?:your )?(?:statement|account)\\b"
  + "|deposit(?:s|ed)? (?:in|into|to) (?:your )?(?:(?:bank|checking|savings) )?account\\b)");
// A unit mention in a clause with any of these is not a positive naming of the unit.
// (Normalized text: "doesn't" reads "doesn t".)
const RESTRICTED_UNIT_NEGATION = new RegExp("\\b(?:"
  + "no|not|never|nor|neither|ineligible|excludes?|excluded|excluding|except|without|unavailable|discontinued"
  + "|instead of|rather than|cannot|can t|won t|doesn t|don t|isn t|aren t|didn t|hasn t|haven t|wasn t|weren t"
  + "|wouldn t|shouldn t|couldn t)\\b");

function restrictedProgramKey(denomination) {
  return typeof denomination === "string" && Object.hasOwn(RESTRICTED_REWARD_CURRENCIES, denomination) ? denomination : null;
}

function restrictedDenominationBinding(denomination) {
  const program = restrictedProgramKey(denomination);
  if (!program) return null;
  const wording = RESTRICTED_DENOMINATION_WORDING[program];
  return {
    program,
    cardKeys: [...RESTRICTED_REWARD_CURRENCIES[program].cardKeys].sort(),
    inBlock: wording ? normalizedAnchorGroup([...wording.inBlock]) : [],
    afterRate: wording ? normalizedAnchorGroup([...wording.afterRate]) : [],
  };
}

function denominationFamily(denomination) {
  if (restrictedProgramKey(denomination)) return "restricted";
  const currency = String(denomination || "").trim().toUpperCase();
  if (!currency || currency === "CASH") return "cash";
  if (currency === "AVIOS") return "avios";
  if (MILE_DENOMINATIONS.has(currency)) return "miles";
  return "points";
}

function denominationAnchorGroups(denomination) {
  const family = denominationFamily(denomination);
  if (family === "cash" || family === "restricted") return [];
  if (family === "miles") return [["mile", "miles"]];
  if (family === "avios") return [["avios"]];
  return [["point", "points"]];
}

function rateTokens(rate, denomination) {
  const family = denominationFamily(denomination);
  return numberForms(rate).flatMap((form) => {
    if (family === "cash") return [form + "%", form + " percent", form + " cash back"];
    if (family === "restricted") return [form + "%", form + " percent"];
    if (family === "miles") return [form + "x", form + " x", form + " mile", form + " miles"];
    if (family === "avios") return [form + "x", form + " x", form + " avios"];
    return [form + "x", form + " x", form + " point", form + " points"];
  }).map(normalizeEvidenceText);
}

function amountTokens(amount) {
  const number = Number(amount);
  const compactThousands = Number.isFinite(number) && number >= 1_000 && number % 1_000 === 0
    ? [String(number / 1_000) + "k", String(number / 1_000) + " k", "$" + String(number / 1_000) + "k", "$" + String(number / 1_000) + " k"]
    : [];
  return [...numberForms(amount).flatMap((form) => [form, `$${form}`]), ...compactThousands]
    .map(normalizeEvidenceText);
}

function normalizedAnchorGroup(values) {
  return [...new Set(values.map(normalizeEvidenceText).filter(Boolean))].sort();
}

function makeRateClaim({
  id,
  kind,
  rate,
  anchor,
  denomination = null,
  conditionGroups = [],
  metadata = {},
}) {
  return {
    id,
    kind,
    expectedValue: Number(rate),
    anchorGroups: [
      normalizedAnchorGroup(categoryAnchors(anchor)),
      ...denominationAnchorGroups(denomination).map(normalizedAnchorGroup),
      ...conditionGroups.map(normalizedAnchorGroup),
    ],
    valueTokens: [...new Set(rateTokens(rate, denomination))].sort(),
    metadata: {
      requiredSourceRole: "PRODUCT_OR_TERMS",
      ...metadata,
      denomination,
      ...(restrictedProgramKey(denomination)
        ? { restrictedDenomination: restrictedDenominationBinding(denomination) }
        : {}),
    },
  };
}

export function extractModeledRewardsClaims(cardName, row) {
  const claims = [];
  for (const [key, value] of Object.entries(row || {}).sort(([left], [right]) => left.localeCompare(right))) {
    if (typeof value !== "number" || NON_RATE_NUMERIC_KEYS.has(key)) continue;
    claims.push(makeRateClaim({
      id: `rate:${key}`,
      kind: "CATEGORY_RATE",
      rate: value,
      anchor: key,
      denomination: row.currency,
      metadata: { category: key },
    }));
  }

  const ruleGroups = [
    ["bonus", Array.isArray(row?.bonusRules) ? row.bonusRules : []],
    ["choice", Array.isArray(row?.choiceBonuses) ? row.choiceBonuses : []],
  ];
  for (const [groupName, rules] of ruleGroups) {
    rules.forEach((rule, ruleIndex) => {
      if (!Number.isFinite(Number(rule?.multiplier))) return;
      const dimensions = [
        { field: "category", kind: "CATEGORY_RATE", values: Array.isArray(rule.categories) ? rule.categories : [] },
        { field: "rewardCategory", kind: "CATEGORY_RATE", values: Array.isArray(rule.rewardCategories) ? rule.rewardCategories : [] },
        { field: "merchantType", kind: "MERCHANT_RATE", values: Array.isArray(rule.merchantTypes) ? rule.merchantTypes : [] },
        { field: "merchantBrand", kind: "MERCHANT_RATE", values: Array.isArray(rule.merchantBrands) ? rule.merchantBrands : [] },
        { field: "portalProgram", kind: "PROGRAM_RATE", values: Array.isArray(rule.portalPrograms) ? rule.portalPrograms : [] },
        { field: "mcc", kind: "MCC_RATE", values: Array.isArray(rule.mccs) ? rule.mccs.map(String) : [] },
      ].filter((dimension) => dimension.values.length > 0);
      const primary = dimensions[0] || { field: "base", kind: "BASE_RATE", values: ["catch-all"] };
      const portalPrograms = dimensions
        .find((dimension) => dimension.field === "portalProgram")
        ?.values.flatMap(categoryAnchors) || [];
      const merchantBrands = dimensions
        .find((dimension) => dimension.field === "merchantBrand")
        ?.values.flatMap(categoryAnchors) || [];
      const relationGroups = [
        ...dimensions.slice(1).map((dimension) => [
          ...dimension.values.flatMap(categoryAnchors),
          ...(rule.portalOnly === true && dimension.field === "merchantType"
            ? categoryAnchors("catch-all")
            : []),
        ]),
        ...(rule.portalOnly === true
          ? [[
              "book through", "booked through", "purchases through", "travel portal",
              ...portalPrograms.flatMap((program) => [
                "through " + program,
                "via " + program,
                "with " + program,
                "using " + program,
              ]),
            ]]
          : []),
        ...(rule.directOnly === true
          ? [[
              "book direct", "booked direct", "purchased direct", "directly with",
              ...merchantBrands.flatMap((brand) => [
                brand + " purchases",
                "purchases at " + brand,
                "purchases with " + brand,
                "when you use your card with " + brand,
              ]),
            ]]
          : []),
      ];
      primary.values.forEach((anchor, anchorIndex) => {
        claims.push(makeRateClaim({
          id: `${groupName}:${ruleIndex}:${primary.field}:${anchorIndex}:${normalizeEvidenceText(anchor).replace(/\s+/g, "-")}`,
          kind: primary.kind,
          rate: rule.multiplier,
          anchor,
          denomination: row.currency,
          conditionGroups: relationGroups,
          metadata: {
            ruleIndex,
            relation: Object.fromEntries(dimensions.map((dimension) => [dimension.field, dimension.values])),
            portalOnly: rule.portalOnly === true,
            directOnly: rule.directOnly === true,
          },
        }));
      });
    });
  }

  if (Number.isFinite(Number(row?.["highest-spend"])) && Array.isArray(row?.highestSpendCategories)) {
    row.highestSpendCategories.forEach((category, index) => {
      claims.push(makeRateClaim({
        id: `highest-spend:${index}:${normalizeEvidenceText(category).replace(/\s+/g, "-")}`,
        kind: "CATEGORY_RATE",
        rate: row["highest-spend"],
        anchor: category,
        denomination: row.currency,
        conditionGroups: [categoryAnchors("highest-spend")],
        metadata: { category, conditional: "highest-spend" },
      }));
    });
  }

  if (Number.isFinite(Number(row?.annualFee))) {
    const annualFee = Number(row.annualFee);
    claims.push({
      id: "annual-fee",
      kind: "ANNUAL_FEE",
      expectedValue: annualFee,
      anchorGroups: [normalizedAnchorGroup(["annual fee"])],
      valueTokens: normalizedAnchorGroup(annualFee === 0
        ? ["no annual fee", "$0", "$0 annual fee", "annual fee $0", "zero annual fee"]
        : amountTokens(annualFee)),
      metadata: { field: "annualFee", requiredSourceRole: "PRICING_OR_TERMS" },
    });
  }

  if (row?.availability === "grandfathered") {
    const tokens = normalizedAnchorGroup([
      "closed to new applicants", "no longer accepting applications", "not available to new applicants", "grandfathered",
    ]);
    claims.push({
      id: "availability:grandfathered",
      kind: "LIFECYCLE_STATUS",
      expectedValue: "grandfathered",
      anchorGroups: [tokens],
      valueTokens: tokens,
      metadata: { field: "availability", requiredSourceRole: "LIFECYCLE_NOTICE" },
    });
  }

  if (row?.cardStatus === "discontinued") {
    const tokens = normalizedAnchorGroup([
      "card discontinued", "product discontinued", "no longer available", "retired product",
      "program ended", "platform shutdown",
    ]);
    claims.push({
      id: "status:discontinued",
      kind: "LIFECYCLE_STATUS",
      expectedValue: "discontinued",
      anchorGroups: [tokens],
      valueTokens: tokens,
      metadata: { field: "cardStatus", requiredSourceRole: "LIFECYCLE_NOTICE" },
    });
  }

  if (typeof row?.discontinuedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.discontinuedAt)) {
    const date = new Date(row.discontinuedAt + "T00:00:00.000Z");
    const dateTokens = normalizedAnchorGroup([
      row.discontinuedAt,
      date.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }),
      date.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }),
    ]);
    claims.push({
      id: "lifecycle:discontinued-at",
      kind: "LIFECYCLE_DATE",
      expectedValue: row.discontinuedAt,
      anchorGroups: [normalizedAnchorGroup(["discontinued", "ended", "closed", "retired", "transition"])],
      valueTokens: dateTokens,
      metadata: { field: "discontinuedAt", requiredSourceRole: "LIFECYCLE_NOTICE" },
    });
  }

  for (const [capKey, capAmount] of Object.entries(row?.caps || {}).sort(([left], [right]) => left.localeCompare(right))) {
    if (!Number.isFinite(Number(capAmount))) continue;
    const period = row?.capPeriods?.[capKey];
    const anchorGroups = [normalizedAnchorGroup(categoryAnchors(capKey))];
    if (period) {
      anchorGroups.push(normalizedAnchorGroup([
        ...(PERIOD_ANCHORS[period] || []),
        period,
      ]));
    }
    claims.push({
      id: `cap:${capKey}`,
      kind: "SPEND_CAP",
      expectedValue: Number(capAmount),
      anchorGroups,
      valueTokens: [...new Set(amountTokens(capAmount))].sort(),
      metadata: { capKey, period: period || null, requiredSourceRole: "PROGRAM_TERMS" },
    });
  }

  if (Number.isFinite(Number(row?.rotating)) && row?.rotatingCalendar && typeof row.rotatingCalendar === "object") {
    for (const [period, entry] of Object.entries(row.rotatingCalendar).sort(([left], [right]) => left.localeCompare(right))) {
      const periodAnchors = normalizedAnchorGroup([
        period,
        period.replace(/^(\d{4})-Q([1-4])$/, "$1 q$2"),
        period.replace(/^(\d{4})-Q([1-4])$/, "q$2 $1"),
        period.replace(/^(\d{4})-Q1$/, "first quarter $1"),
        period.replace(/^(\d{4})-Q2$/, "second quarter $1"),
        period.replace(/^(\d{4})-Q3$/, "third quarter $1"),
        period.replace(/^(\d{4})-Q4$/, "fourth quarter $1"),
      ]);
      for (const [categoryIndex, category] of (entry?.categories || []).entries()) {
        claims.push({
          ...makeRateClaim({
            id: `rotating:${period}:${categoryIndex}:${normalizeEvidenceText(category).replace(/\s+/g, "-")}`,
            kind: "TEMPORAL_CATEGORY_RATE",
            rate: row.rotating,
            anchor: category,
            denomination: row.currency,
            metadata: { category, period },
          }),
          anchorGroups: [
            normalizedAnchorGroup(categoryAnchors(category)),
            periodAnchors,
          ],
        });
      }
    }
  }

  return claims
    .map((claim) => ({
      ...claim,
      anchorGroups: claim.anchorGroups.map((group) => [...group].sort()),
      valueTokens: [...claim.valueTokens].sort(),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function exactRawNamesForBonus(bonus) {
  return [...new Set([
    typeof bonus?.cardName === "string" ? bonus.cardName : null,
    ...(Array.isArray(bonus?.cardMatchers)
      ? bonus.cardMatchers.flatMap((matcher) => Array.isArray(matcher?.names) ? matcher.names : [])
      : []),
  ].filter((value) => typeof value === "string" && value.length > 0))];
}

export function deriveExactWelcomeBonusCandidates(rewardsCatalog, welcomeBonuses) {
  const byRawName = new Map();
  for (const bonus of Array.isArray(welcomeBonuses) ? welcomeBonuses : []) {
    if (typeof bonus?.source !== "string" || bonus.source.length === 0) continue;
    for (const rawName of exactRawNamesForBonus(bonus)) {
      const candidates = byRawName.get(rawName) || [];
      candidates.push({
        rawName,
        bonusId: String(bonus.id || ""),
        issuer: String(bonus.issuer || ""),
        source: bonus.source,
      });
      byRawName.set(rawName, candidates);
    }
  }
  const result = {};
  for (const cardName of Object.keys(rewardsCatalog || {}).sort()) {
    const unique = new Map();
    for (const candidate of byRawName.get(cardName) || []) {
      unique.set(`${candidate.rawName}\u0000${candidate.source}`, candidate);
    }
    result[cardName] = [...unique.values()]
      .sort((left, right) => left.source.localeCompare(right.source) || left.bonusId.localeCompare(right.bonusId));
  }
  return result;
}

export function assertAllowedRewardsEvidenceUrl(value, allowedHosts = ALLOWED_HOSTS) {
  let url;
  try {
    url = value instanceof URL ? new URL(value.toString()) : new URL(value);
  } catch {
    throw new Error("SECURITY_BLOCKED: source is not a valid URL");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("SECURITY_BLOCKED: URL must be credential-free HTTPS");
  }
  if (url.port && url.port !== "443") {
    throw new Error("SECURITY_BLOCKED: only the default HTTPS port is allowed");
  }
  if (!allowedHosts.has(hostname)) {
    throw new Error(`SECURITY_BLOCKED: host is not explicitly allowed: ${hostname}`);
  }
  if (net.isIP(hostname)) {
    throw new Error("SECURITY_BLOCKED: literal IP destinations are not allowed");
  }
  url.hostname = hostname;
  return url;
}

export function redactRewardsObservationUrl(value) {
  const url = new URL(value);
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function isPublicRewardsEvidenceAddress(address) {
  return isPublicNetworkAddress(address);
}

export function createRewardsEvidencePinnedLookup(addresses) {
  const reviewed = (Array.isArray(addresses) ? addresses : [])
    .map(({ address, family }) => ({ address, family: Number(family) || net.isIP(address) }))
    .filter(({ address, family }) => (family === 4 || family === 6) && isPublicRewardsEvidenceAddress(address));
  if (reviewed.length === 0) throw new Error("SECURITY_BLOCKED: no reviewed public address to pin");
  return (_hostname, options, callback) => {
    const requestedFamily = typeof options === "number" ? options : Number(options?.family) || 0;
    const candidates = requestedFamily ? reviewed.filter(({ family }) => family === requestedFamily) : reviewed;
    if (candidates.length === 0) {
      callback(Object.assign(
        new Error("SECURITY_BLOCKED: pinned DNS results do not match the requested address family"),
        { code: "EAI_ADDRFAMILY" },
      ));
      return;
    }
    if (typeof options === "object" && options?.all === true) {
      callback(null, candidates);
      return;
    }
    callback(null, candidates[0].address, candidates[0].family);
  };
}

async function resolveAllowedUrl(value, options = {}) {
  const url = assertAllowedRewardsEvidenceUrl(value, options.allowedHosts || ALLOWED_HOSTS);
  const resolver = options.resolver || dns.lookup;
  const addresses = await resolver(url.hostname, { all: true, verbatim: true });
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error(`SECURITY_BLOCKED: no DNS result for ${url.hostname}`);
  }
  const unsafe = addresses.find(({ address }) => !isPublicRewardsEvidenceAddress(address));
  if (unsafe) {
    throw new Error(`SECURITY_BLOCKED: ${url.hostname} resolved to a non-public address`);
  }
  return {
    url,
    addresses: addresses.map(({ address, family }) => ({
      address,
      family: Number(family) || net.isIP(address),
    })),
  };
}

function readBoundedResponse(response, maxBytes) {
  return new Promise((resolve, reject) => {
    const declaredLength = Number(response.headers["content-length"]);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      response.destroy();
      reject(new Error(`RESPONSE_TOO_LARGE: declared body exceeds ${maxBytes} bytes`));
      return;
    }
    const chunks = [];
    let total = 0;
    response.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        response.destroy(new Error(`RESPONSE_TOO_LARGE: body exceeds ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    response.once("end", () => resolve(Buffer.concat(chunks, total)));
    response.once("error", reject);
  });
}

function requestPinnedEvidence(resolution, options = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(resolution.url, {
      method: "GET",
      signal: options.signal,
      autoSelectFamily: false,
      lookup: createRewardsEvidencePinnedLookup(resolution.addresses),
      maxHeaderSize: options.maxHeaderBytes || MAX_RESPONSE_HEADER_BYTES,
      headers: {
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9,application/pdf;q=0.1",
        "accept-encoding": "identity",
        "cache-control": "no-cache",
        "user-agent": USER_AGENT,
        ...(options.requestHeaders || {}),
      },
    }, async (response) => {
      try {
        const body = await readBoundedResponse(response, options.maxBytes || MAX_RESPONSE_BYTES);
        resolve({
          status: Number(response.statusCode) || 0,
          headers: Object.fromEntries(
            Object.entries(response.headers).map(([key, value]) => [
              key.toLowerCase(),
              Array.isArray(value) ? value[0] : value == null ? null : String(value),
            ]),
          ),
          body,
        });
      } catch (error) {
        reject(error);
      }
    });
    request.once("error", reject);
    request.end();
  });
}

async function requestEvidenceWithReviewedRedirects(initialUrl, options = {}) {
  let current = await resolveAllowedUrl(initialUrl, options);
  const redirectHosts = [];
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    redirectHosts.push(current.url.hostname);
    const response = options.requestImpl
      ? await options.requestImpl(current, options)
      : await requestPinnedEvidence(current, options);
    if (response.status === 304 || response.status < 300 || response.status >= 400) {
      return {
        response,
        finalUrl: current.url.toString(),
        redirectCount,
        redirectHosts,
      };
    }
    const location = response.headers?.location;
    if (!location) throw new Error("HTTP_ERROR: redirect response omitted Location");
    if (redirectCount === MAX_REDIRECTS) {
      throw new Error(`REDIRECT_LIMIT: more than ${MAX_REDIRECTS} redirects`);
    }
    current = await resolveAllowedUrl(new URL(location, current.url), options);
  }
  throw new Error("REDIRECT_LIMIT: redirect bound exceeded");
}

// Accounted acquisition (D-C7-1): each hop, its DNS included, runs inside its own admission. The
// admitted-host check happens before admission, so a disallowed redirect spends nothing; the hop's
// deadline was fixed before its START was appended, so the final response is observed no later
// than that START plus the timeout, and no pacing wait is ever inside a hop's timeout.
async function requestEvidenceThroughAccountedHops(initialUrl, options) {
  let url = assertAllowedRewardsEvidenceUrl(initialUrl, options.allowedHosts);
  const redirectHosts = [];
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    redirectHosts.push(url.hostname);
    const hopUrl = url;
    const { response, receivedAt } = await options.accounted.hop(hopUrl.hostname, async (deadline) => {
      const resolution = await resolveAllowedUrl(hopUrl, { allowedHosts: options.allowedHosts });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
      try {
        const hopResponse = await requestPinnedEvidence(resolution, { signal: controller.signal, maxBytes: options.maxBytes });
        const receivedAtMs = Date.now();
        if (receivedAtMs > deadline) throw Object.assign(new Error("hop deadline passed"), { name: "AbortError" });
        return { response: hopResponse, receivedAt: new Date(receivedAtMs).toISOString() };
      } finally {
        clearTimeout(timer);
      }
    });
    if (response.status === 304 || response.status < 300 || response.status >= 400) {
      return { response, finalUrl: url.toString(), redirectCount, redirectHosts, receivedAt };
    }
    const location = response.headers?.location;
    if (!location) throw new Error("HTTP_ERROR: redirect response omitted Location");
    if (redirectCount === MAX_REDIRECTS) {
      throw new Error(`REDIRECT_LIMIT: more than ${MAX_REDIRECTS} redirects`);
    }
    url = assertAllowedRewardsEvidenceUrl(new URL(location, url), options.allowedHosts);
  }
  throw new Error("REDIRECT_LIMIT: redirect bound exceeded");
}

function tokenOccurrenceIndexes(text, token) {
  const indexes = [];
  if (!token) return indexes;
  let cursor = 0;
  while (cursor < text.length) {
    const index = text.indexOf(token, cursor);
    if (index === -1) break;
    const before = index === 0 ? " " : text[index - 1];
    const after = index + token.length >= text.length ? " " : text[index + token.length];
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) indexes.push(index);
    cursor = index + Math.max(1, token.length);
  }
  return indexes;
}

function groupPresent(text, group) {
  return group.some((token) => tokenOccurrenceIndexes(text, token).length > 0);
}

function scopedEvidenceWindow(text, anchorIndex, anchorLength, maxChars) {
  const lowerBound = Math.max(0, anchorIndex - maxChars);
  const upperBound = Math.min(text.length, anchorIndex + anchorLength + maxChars);
  const leftSegment = text.slice(lowerBound, anchorIndex);
  const rightSegment = text.slice(anchorIndex + anchorLength, upperBound);
  const delimiterPattern = /[|]|\.(?=\s|$)/g;
  let start = lowerBound;
  for (const match of leftSegment.matchAll(delimiterPattern)) {
    start = lowerBound + match.index + match[0].length;
  }
  const rightMatch = delimiterPattern.exec(rightSegment);
  const end = rightMatch
    ? anchorIndex + anchorLength + rightMatch.index
    : upperBound;
  return {
    text: text.slice(start, end).trim(),
    anchorIndex: anchorIndex - start,
  };
}

function closestRateExpressions(window, anchorIndex, anchorLength) {
  const ratePattern = /\b\d+(?:\.\d+)?\s*(?:x|%|percent|cash back|(?:[a-z][a-z0-9-]*\s+){0,3}points?|avios|(?:[a-z][a-z0-9-]*\s+){0,2}miles?)(?![a-z0-9])/g;
  const anchorCenter = anchorIndex + anchorLength / 2;
  const candidates = [...window.matchAll(ratePattern)].map((match) => ({
    expression: normalizeEvidenceText(match[0]),
    index: match.index,
    length: match[0].length,
    distance: Math.abs(match.index + match[0].length / 2 - anchorCenter),
  })).filter((candidate) => {
    const before = window.slice(Math.max(0, candidate.index - 80), candidate.index);
    const clauseBoundary = Math.max(before.lastIndexOf(";"), before.lastIndexOf("."), before.lastIndexOf("|"));
    const clauseBefore = before.slice(clauseBoundary + 1);
    const after = window.slice(candidate.index + candidate.length, candidate.index + candidate.length + 80);
    const scopedContext = clauseBefore + " " + candidate.expression + " " + after.split(/[;|]|\.(?=\s|$)/)[0];
    const uncertaintyContext = clauseBefore.slice(-40) + " " + candidate.expression;
    const uncertainRate = /\b(up to|as much as)\b/.test(uncertaintyContext);
    const invalidRelation = /\b(does not|do not|did not|not earn|never earns?|no longer earns?|after meeting|once you|ineligible|excludes?|except)\b/.test(scopedContext);
    return !uncertainRate && !invalidRelation;
  }).sort((left, right) => left.distance - right.distance || left.index - right.index);
  if (candidates.length === 0) return [];
  const preceding = candidates
    .filter((candidate) => candidate.index + candidate.length <= anchorIndex)
    .sort((left, right) => right.index - left.index);
  if (preceding.length === 1) return [preceding[0]];
  const closestDistance = candidates[0].distance;
  return candidates.filter((candidate) => Math.abs(candidate.distance - closestDistance) < 0.001);
}

function rateExpressionMatchesClaim(expression, claim) {
  const numericMatch = String(expression).match(/\d+(?:\.\d+)?/);
  const numeric = Number(numericMatch?.[0]);
  if (!Number.isFinite(numeric) || numeric !== Number(claim.expectedValue)) return false;
  const normalized = normalizeEvidenceText(expression);
  const family = denominationFamily(claim.metadata?.denomination);
  if (family === "cash") return /(?:%|percent|cash back)/.test(normalized);
  if (family === "restricted") return /(?:%|percent)/.test(normalized) && !/cash back/.test(normalized);
  if (family === "miles") return /(?:x\b|mile|miles)/.test(normalized);
  if (family === "avios") return /(?:x\b|avios)/.test(normalized);
  if (/x\b/.test(normalized)) return true;
  const pointMatch = normalized.match(/^\d+(?:\.\d+)?\s+(.+\s+)?points?$/);
  if (!pointMatch) return false;
  const prefix = normalizeEvidenceText(pointMatch[1] || "");
  if (!prefix) return true;
  const denomination = String(claim.metadata?.denomination || "").toUpperCase();
  const allowedPrefixes = [
    "reward",
    "rewards",
    ...(POINT_DENOMINATION_PREFIXES[denomination] || []),
  ];
  return allowedPrefixes.includes(prefix);
}

function identityTerms(cardName) {
  const terms = normalizeEvidenceText(cardName).split(" ")
    .filter((term) => term.length >= 3 && !IDENTITY_STOP_WORDS.has(term));
  return [...new Set(terms)];
}

function blockCanProveProduct(cardName, block) {
  const targetTokens = new Set(normalizeEvidenceText(cardName).split(" ").filter(Boolean));
  const headings = Array.isArray(block?.headings) ? block.headings : [];
  const deepestHeading = normalizeEvidenceText(headings.at(-1) || "");
  if (!deepestHeading) return true;
  // Mastercard's "World Elite" network tier is not a product variant.  The
  // U.S. Bank Prime/Amazon terms use that tier in the variant heading, so do
  // not reject an otherwise exact Prime Business block merely because the
  // target catalog name omits the network suffix.
  const headingTokens = deepestHeading
    .replace(/\bworld elite\b/g, "world")
    .split(" ");
  const conflictingVariant = headingTokens
    .some((token) => PRODUCT_VARIANT_TERMS.has(token) && !targetTokens.has(token));
  return !conflictingVariant;
}

function relationIsPositive(window, anchorIndex, anchorLength, valueIndex, valueLength, claimKind) {
  const start = Math.max(0, Math.min(anchorIndex, valueIndex) - 8);
  const end = Math.min(window.length, Math.max(anchorIndex + anchorLength, valueIndex + valueLength) + 8);
  const relation = window.slice(start, end);
  if (/\b(no|not|never|ineligible|excludes?|excluded|except|without|does not|do not|did not|cannot|can t|won t)\b/.test(relation)) {
    return false;
  }
  if (!String(claimKind || "").endsWith("_RATE")) return true;
  const uncertaintyContext = window.slice(Math.max(0, valueIndex - 40), valueIndex + valueLength);
  if (/\b(up to|as much as)\b/.test(uncertaintyContext)) return false;
  return !/\b(after meeting|once you)\b/.test(relation);
}

// The scoped window is the rate's sentence (it ends at "." or "|"); the heading chain is
// what the block's own headings say about everything under them.
function restrictedRateInCashContext(window, headingContext) {
  return RESTRICTED_CASH_WORDING.test(window) || RESTRICTED_CASH_WORDING.test(headingContext || "");
}

function positiveUnitMention(text, phrase) {
  for (const index of tokenOccurrenceIndexes(text, phrase)) {
    const left = text.slice(Math.max(0, index - 40), index).split(/[.;|]/).at(-1);
    const right = text.slice(index + phrase.length, index + phrase.length + 40).split(/[.;|]/)[0];
    const clause = (left + phrase + right).trim();
    if (!RESTRICTED_UNIT_NEGATION.test(clause)) return clause;
  }
  return null;
}

// The unit must be named by the proving block itself (its text carries its heading
// chain), or directly after the matched rate for `afterRate` wording.
function restrictedUnitProof(blockText, window, candidate, binding) {
  const following = window.slice(candidate.index + candidate.length).trimStart();
  for (const phrase of binding.afterRate) {
    if (tokenOccurrenceIndexes(following, phrase)[0] === 0) {
      const excerpt = (candidate.expression + " " + phrase).trim();
      return { phrase, basis: "AFTER_RATE", excerpt, excerptHash: sha256(excerpt) };
    }
  }
  for (const phrase of binding.inBlock) {
    const excerpt = positiveUnitMention(blockText, phrase);
    if (excerpt) return { phrase, basis: "IN_BLOCK", excerpt, excerptHash: sha256(excerpt) };
  }
  return null;
}

export function proveRewardsEvidenceClaim(normalizedText, claim, options = {}) {
  const nearbyChars = Number(options.nearbyChars) || NEARBY_CHARS;
  const restrictedBinding = restrictedDenominationBinding(claim.metadata?.denomination);
  const unitText = [normalizedText, options.unitContext].filter(Boolean).join(" | ");
  let refusedExcerptHash = null;
  const primaryGroup = claim.anchorGroups?.[0] || [];
  const primaryOccurrences = primaryGroup.flatMap((anchor) => (
    tokenOccurrenceIndexes(normalizedText, anchor).map((index) => ({ anchor, index }))
  ));
  for (const occurrence of primaryOccurrences.sort((left, right) => left.index - right.index)) {
    const scoped = scopedEvidenceWindow(
      normalizedText,
      occurrence.index,
      occurrence.anchor.length,
      nearbyChars,
    );
    const window = scoped.text;
    const allAnchorsPresent = (claim.anchorGroups || []).every((group) => groupPresent(window, group));
    if (!allAnchorsPresent) continue;
    let matchedValueToken = null;
    let denominationProof = null;
    if (String(claim.kind || "").endsWith("_RATE")) {
      const closestExpressions = closestRateExpressions(window, scoped.anchorIndex, occurrence.anchor.length);
      const closestMatches = closestExpressions.map((candidate) => ({
        ...candidate,
        matchedToken: rateExpressionMatchesClaim(candidate.expression, claim)
          && !(restrictedBinding && restrictedRateInCashContext(window, options.headingContext))
          ? candidate.expression
          : null,
      }));
      if (closestMatches.length === 0
        || closestMatches.some((candidate) => !candidate.matchedToken)
        || closestMatches.some((candidate) => !relationIsPositive(
          window,
          scoped.anchorIndex,
          occurrence.anchor.length,
          candidate.index,
          candidate.length,
          claim.kind,
        ))) continue;
      matchedValueToken = closestMatches[0].matchedToken;
      if (restrictedBinding) {
        denominationProof = restrictedUnitProof(unitText, window, closestMatches[0], restrictedBinding);
        if (!denominationProof) {
          refusedExcerptHash ??= sha256(window);
          continue;
        }
      }
    } else {
      const valueMatches = (claim.valueTokens || []).flatMap((token) => (
        tokenOccurrenceIndexes(window, token).map((index) => ({ token, index }))
      ));
      const valueMatch = valueMatches.find((candidate) => relationIsPositive(
        window,
        scoped.anchorIndex,
        occurrence.anchor.length,
        candidate.index,
        candidate.token.length,
        claim.kind,
      ));
      matchedValueToken = valueMatch?.token || null;
      if (!matchedValueToken) continue;
    }
    const excerpt = window;
    return {
      claimId: claim.id,
      status: "PROVED",
      matchedAnchor: occurrence.anchor,
      matchedValueToken,
      excerpt,
      excerptHash: sha256(excerpt),
      ...(denominationProof ? { denominationProof } : {}),
    };
  }
  return {
    claimId: claim.id,
    status: "MISSING",
    ...(refusedExcerptHash ? { reason: "RESTRICTED_DENOMINATION_NOT_NAMED", refusedExcerptHash } : {}),
    expectedAnchorGroups: claim.anchorGroups,
    expectedValueTokens: claim.valueTokens,
  };
}

// A restricted claim is admitted only as the evaluator itself defines it: the binding
// is recomputed from the denomination, never read from the claim, and the program must
// name this exact card.
function restrictedClaimGate(cardName, claim) {
  const expected = restrictedDenominationBinding(claim.metadata?.denomination);
  const recorded = claim.metadata?.restrictedDenomination;
  const refuse = (reason) => ({ claimId: claim.id, status: "MISSING", reason });
  if (!expected) return recorded === undefined ? null : refuse("CLAIM_METADATA_MISMATCH");
  if (canonicalJson(recorded) !== canonicalJson(expected)) return refuse("CLAIM_METADATA_MISMATCH");
  if (!expected.cardKeys.includes(cardName)) return refuse("RESTRICTED_PROGRAM_CARD_MISMATCH");
  if (expected.inBlock.length + expected.afterRate.length === 0) return refuse("RESTRICTED_DENOMINATION_WORDING_UNREVIEWED");
  return null;
}

function buildRewardsIdentityProof(cardName, normalizedText) {
  const terms = identityTerms(cardName);
  const identityTermResults = terms.flatMap((term) => {
    const index = tokenOccurrenceIndexes(normalizedText, term)[0];
    if (!Number.isInteger(index)) return [];
    const excerptStart = Math.max(0, index - Math.floor(MAX_PROOF_EXCERPT_CHARS / 2));
    const excerpt = normalizedText.slice(excerptStart, excerptStart + MAX_PROOF_EXCERPT_CHARS).trim();
    return [{ term, status: "PROVED", excerpt, excerptHash: sha256(excerpt) }];
  });
  const matchedTerms = identityTermResults.map((result) => result.term);
  const exactPhrase = normalizeEvidenceText(cardName);
  const exactPhraseAliases = exactPhrase.endsWith(" business card")
    ? [exactPhrase.replace(/ business card$/, " business world elite mastercard")]
    : [];
  const exactPhraseMatch = [exactPhrase, ...exactPhraseAliases]
    .map((phrase) => ({ phrase, index: tokenOccurrenceIndexes(normalizedText, phrase)[0] }))
    .find(({ index }) => Number.isInteger(index));
  const exactPhraseProof = exactPhraseMatch
    ? (() => {
        const excerptStart = Math.max(0, exactPhraseMatch.index - Math.floor(MAX_PROOF_EXCERPT_CHARS / 2));
        const excerpt = normalizedText.slice(excerptStart, excerptStart + MAX_PROOF_EXCERPT_CHARS).trim();
        return {
          status: "PROVED",
          phrase: exactPhrase,
          matchedPhrase: exactPhraseMatch.phrase,
          aliasUsed: exactPhraseMatch.phrase !== exactPhrase,
          excerpt,
          excerptHash: sha256(excerpt),
        };
      })()
    : { status: "MISSING", phrase: exactPhrase, aliases: exactPhraseAliases };
  const minimumIdentityTerms = terms.length;
  const requiresExactPhrase = terms.length < 2;
  const identityProved = matchedTerms.length === minimumIdentityTerms
    && (!requiresExactPhrase || exactPhraseProof.status === "PROVED");
  return {
    status: identityProved ? "PROVED" : "MISSING",
    expectedTerms: terms,
    matchedTerms,
    minimumTerms: minimumIdentityTerms,
    requiresExactPhrase,
    exactPhraseProof,
    termResults: identityTermResults,
  };
}


function evidenceBlockContent(block) {
  const headingPrefix = normalizeEvidenceText((block.headings || []).join(" | "));
  const prefix = headingPrefix ? headingPrefix + " | " : "";
  return prefix && block.text.startsWith(prefix)
    ? block.text.slice(prefix.length)
    : block.text;
}

function normalizedProductMarker(value) {
  return normalizeEvidenceText(value).replace(/:+$/, "").trim();
}

let catalogProductMarkerSet;
// The catalog key set decides product segmentation, so it is an evaluator input. A caller
// that must be reproducible (conformance digest, successor ledger) supplies it explicitly.
let productMarkerSetOverride = null;

export function rewardsProductMarkerSet(rewardsCatalog) {
  if (!rewardsCatalog || typeof rewardsCatalog !== "object" || Array.isArray(rewardsCatalog)) {
    throw new TypeError("product marker catalog must be a REWARDS_CATALOG object");
  }
  return new Set(Object.keys(rewardsCatalog).map(normalizedProductMarker));
}

function isCatalogProductMarker(value) {
  if (productMarkerSetOverride) return productMarkerSetOverride.has(normalizedProductMarker(value));
  if (!catalogProductMarkerSet) {
    const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
    const rewardsCatalog = catalog?.REWARDS_CATALOG;
    if (!rewardsCatalog || typeof rewardsCatalog !== "object" || Array.isArray(rewardsCatalog)) {
      throw new Error("public/data/catalog.json must publish REWARDS_CATALOG as an object");
    }
    catalogProductMarkerSet = new Set(Object.keys(rewardsCatalog).map(normalizedProductMarker));
  }
  return catalogProductMarkerSet.has(normalizedProductMarker(value));
}

function isProductMarker(value, maxTokens = Number.POSITIVE_INFINITY) {
  const marker = normalizedProductMarker(value);
  const tokenCount = marker.split(" ").length;
  return marker.length <= 120 && tokenCount >= 2 && tokenCount <= maxTokens
    && /\b(?:card|mastercard|visa)$/.test(marker);
}

// "World Elite" names a Mastercard network tier, not a product variant: the
// issuer's own short heading ("Citi AAdvantage Platinum Select Card") must not
// read as a sibling of "... Platinum Select World Elite Mastercard". "Elite"
// stays a variant elsewhere (Citi Strata Elite vs Strata Premier).
function productVariantTokens(normalizedText) {
  const tokens = normalizedText.replace(/\bworld elite\b/g, "world").split(" ").filter(Boolean);
  return [...new Set(tokens.filter((term) => PRODUCT_VARIANT_TERMS.has(term)))].sort();
}

function productFamilyIdentity(value) {
  const normalized = normalizedProductMarker(value);
  const tokens = normalized.split(" ").filter(Boolean);
  return {
    core: [...new Set(tokens.filter((term) => (
      term.length >= 3 && !IDENTITY_STOP_WORDS.has(term) && !PRODUCT_VARIANT_TERMS.has(term)
    )))].sort(),
    variants: productVariantTokens(normalized),
  };
}

function isTargetFamilyMarker(value, cardName, maxTokens = 8) {
  const marker = normalizedProductMarker(value);
  const tokenCount = marker.split(" ").length;
  if (marker.length > 120 || tokenCount < 2 || tokenCount > maxTokens) return false;
  const markerIdentity = productFamilyIdentity(marker);
  const targetIdentity = productFamilyIdentity(cardName);
  return markerIdentity.core.length >= 1
    && markerIdentity.variants.length > 0
    && targetIdentity.variants.length > 0
    && canonicalJson(markerIdentity.core) === canonicalJson(targetIdentity.core);
}

function blockProductMarkers(block, cardName) {
  const headingMarkers = (Array.isArray(block?.headings) ? block.headings : [])
    .map(normalizedProductMarker)
    .filter((marker) => (
      isCatalogProductMarker(marker) || isProductMarker(marker) || isTargetFamilyMarker(marker, cardName)
    ));
  const contentMarker = normalizedProductMarker(evidenceBlockContent(block));
  return [...new Set([
    ...headingMarkers,
    ...(isCatalogProductMarker(contentMarker)
      || isProductMarker(contentMarker, 8)
      || isTargetFamilyMarker(contentMarker, cardName)
      ? [contentMarker]
      : []),
  ])];
}

function productMarkerMatchesTarget(marker, cardName, allowSubset = false) {
  const normalizedMarker = normalizedProductMarker(marker);
  const target = normalizeEvidenceText(cardName);
  if (isCatalogProductMarker(normalizedMarker)) return normalizedMarker === target;
  if (buildRewardsIdentityProof(cardName, normalizedMarker).status === "PROVED") return true;
  if (!allowSubset) return false;
  const markerTokens = new Set(normalizedMarker.split(" "));
  const targetTokens = new Set(target.split(" "));
  if (canonicalJson(productVariantTokens(normalizedMarker)) !== canonicalJson(productVariantTokens(target))) return false;
  const markerCore = [...markerTokens]
    .filter((term) => term.length >= 3 && !IDENTITY_STOP_WORDS.has(term) && !PRODUCT_VARIANT_TERMS.has(term));
  return markerCore.length > 0 && markerCore.every((term) => targetTokens.has(term));
}

function captureHasDifferentProductMarker(capture, cardName, allowSubset = false) {
  return (capture.blocks || []).some((block) => (
    blockProductMarkers(block, cardName)
      .some((marker) => !productMarkerMatchesTarget(marker, cardName, allowSubset))
  ));
}

function productRunEvidenceBlocks(blocks, cardName, allowSubset = false) {
  const target = normalizeEvidenceText(cardName);
  const result = [];
  let inTargetRun = false;
  for (const block of blocks || []) {
    const content = evidenceBlockContent(block);
    const markers = blockProductMarkers(block, cardName);
    const marker = markers.at(-1);
    if (marker) inTargetRun = productMarkerMatchesTarget(marker, cardName, allowSubset);
    if (!inTargetRun) continue;
    const headings = [...(Array.isArray(block?.headings) ? block.headings : []), target];
    const text = normalizeEvidenceText([target, content].filter(Boolean).join(" | "));
    if (text) result.push({ text, headings });
  }
  return result;
}

function atomicEvidenceSections(blocks) {
  const sourceAtomic = Array.isArray(blocks) ? blocks : [];
  const atomic = sourceAtomic.map((block) => {
    const headings = Array.isArray(block?.headings) ? block.headings : [];
    const headingContext = normalizeEvidenceText(headings.join(" "));
    const content = evidenceBlockContent(block);
    return {
      ...block,
      text: normalizeEvidenceText([headingContext, content].filter(Boolean).join(" | ")),
    };
  });
  const seen = new Set();
  return atomic.filter((block) => {
    const key = stableHash({ headings: block.headings || [], text: block.text || "" });
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function evaluateNormalizedRewardsCapture(cardName, claims, capture, options = {}) {
  if (options.productMarkerCatalog === undefined) return evaluateNormalizedCapture(cardName, claims, capture, options);
  const previous = productMarkerSetOverride;
  productMarkerSetOverride = rewardsProductMarkerSet(options.productMarkerCatalog);
  try {
    return evaluateNormalizedCapture(cardName, claims, capture, options);
  } finally {
    productMarkerSetOverride = previous;
  }
}

function evaluateNormalizedCapture(cardName, claims, capture, options) {
  const title = normalizeEvidenceText(capture.blocks?.[0]?.headings?.[0] || "");
  const titleProvesTarget = buildRewardsIdentityProof(cardName, title).status === "PROVED";
  const targetMarkerPresent = (capture.blocks || []).some((block) => (
    blockProductMarkers(block, cardName)
      .some((marker) => productMarkerMatchesTarget(marker, cardName, titleProvesTarget))
  ));
  const differentProductMarkerPresent = captureHasDifferentProductMarker(capture, cardName, titleProvesTarget);
  const candidateBlocks = targetMarkerPresent && differentProductMarkerPresent
    ? productRunEvidenceBlocks(capture.blocks, cardName, titleProvesTarget)
    : [
        ...atomicEvidenceSections(capture.blocks),
        ...productRunEvidenceBlocks(capture.blocks, cardName, titleProvesTarget),
      ];
  const identityScopedBlocks = candidateBlocks
    .filter((block) => blockCanProveProduct(cardName, block))
    .map((block) => ({
      ...block,
      identityProof: buildRewardsIdentityProof(cardName, block.text),
    }))
    .filter((block) => block.identityProof.status === "PROVED");
  const identityProof = identityScopedBlocks[0]?.identityProof
    || buildRewardsIdentityProof(cardName, capture.text);
  const claimResults = claims.map((claim) => {
    const restricted = restrictedClaimGate(cardName, claim);
    if (restricted) return restricted;
    let refusedRestrictedProof = null;
    for (const block of identityScopedBlocks) {
      const result = proveRewardsEvidenceClaim(block.text, claim,
        { headingContext: normalizeEvidenceText((Array.isArray(block.headings) ? block.headings : []).join(" | ")) });
      if (result.status === "PROVED") {
        return { ...result, evidenceBlockHash: sha256(block.text) };
      }
      if (result.reason === "RESTRICTED_DENOMINATION_NOT_NAMED" && !refusedRestrictedProof) {
        refusedRestrictedProof = { refusedEvidenceBlockHash: sha256(block.text), refusedExcerptHash: result.refusedExcerptHash };
      }
    }
    if (refusedRestrictedProof) {
      return { claimId: claim.id, status: "MISSING", reason: "RESTRICTED_DENOMINATION_NOT_NAMED", ...refusedRestrictedProof };
    }
    return {
      claimId: claim.id,
      status: "MISSING",
      reason: identityScopedBlocks.length === 0 ? "PRODUCT_IDENTITY_MISSING" : "CLAIM_NOT_PROVED_IN_PRODUCT_BLOCK",
    };
  });
  const allClaimsProved = claims.length > 0 && claimResults.every((result) => result.status === "PROVED");
  const semanticStatus = identityScopedBlocks.length > 0 && allClaimsProved
    ? "VERIFIED"
    : "EVIDENCE_DEBT";
  return {
    semanticStatus,
    semanticReason: semanticStatus === "VERIFIED"
      ? null
      : claims.length === 0
        ? "NO_MODELED_CLAIMS"
        : identityScopedBlocks.length === 0
          ? "PRODUCT_IDENTITY_MISSING"
          : "CLAIM_PROOF_INCOMPLETE",
    contentHash: sha256(capture.text),
    normalizedTextLength: capture.text.length,
    normalizedBlockCount: capture.blocks.length,
    identityProof,
    claimResults,
    ...(options.includeNormalizedCapture === true ? { normalizedCapture: capture } : {}),
  };
}

/**
 * Validate a bounded preparation batch without promoting any observation.
 * This is intentionally a pure invariant check: it only inspects the supplied
 * observations and requires every named record to remain EVIDENCE_DEBT.
 */
export function validateRewardsEvidenceDebtInvariant(observations, cardNames) {
  const expected = [...new Set((Array.isArray(cardNames) ? cardNames : [])
    .map((name) => String(name || "").trim())
    .filter(Boolean))].sort();
  const byCard = new Map((Array.isArray(observations) ? observations : [])
    .filter((observation) => observation && typeof observation.cardName === "string")
    .map((observation) => [observation.cardName, observation]));
  const missing = expected.filter((cardName) => !byCard.has(cardName));
  const violations = expected
    .filter((cardName) => byCard.has(cardName) && byCard.get(cardName).semanticStatus !== "EVIDENCE_DEBT")
    .map((cardName) => ({ cardName, semanticStatus: byCard.get(cardName).semanticStatus }));
  return {
    ok: missing.length === 0 && violations.length === 0,
    expectedCardNames: expected,
    observedCardNames: [...byCard.keys()].sort(),
    missing,
    violations,
  };
}

export function evaluateRewardsSemanticEvidence(cardName, claims, body, contentType, options = {}) {
  const visible = extractVisibleEvidenceText(body, contentType, options);
  if (visible.status !== "OK") {
    return {
      semanticStatus: "EVIDENCE_DEBT",
      semanticReason: visible.status,
      contentHash: visible.text ? sha256(visible.text) : null,
      identityProof: { status: "MISSING", expectedTerms: identityTerms(cardName) },
      claimResults: claims.map((claim) => ({
        claimId: claim.id,
        status: "MISSING",
        reason: visible.status,
      })),
    };
  }
  return evaluateNormalizedRewardsCapture(cardName, claims, {
    text: visible.text,
    blocks: visible.blocks,
  }, options);
}

function resolveRewardsCatalogRow(rewardsCatalog, cardName, visited = new Set()) {
  if (visited.has(cardName)) throw new Error(`REWARDS_CATALOG variant cycle at ${cardName}`);
  const row = rewardsCatalog?.[cardName];
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const nextVisited = new Set(visited);
  nextVisited.add(cardName);
  if (!row.variantOf) return { row: { ...row }, inheritanceChain: [cardName] };
  const parentName = String(row.variantOf);
  const parent = resolveRewardsCatalogRow(rewardsCatalog, parentName, nextVisited);
  return parent
    ? { row: { ...parent.row, ...row }, inheritanceChain: [...parent.inheritanceChain, cardName] }
    : { row: { ...row }, inheritanceChain: [cardName] };
}

function chooseCandidateSource(candidates) {
  const bySource = new Map();
  for (const candidate of candidates || []) {
    if (!bySource.has(candidate.source)) bySource.set(candidate.source, candidate);
  }
  return [...bySource.values()].sort((left, right) => left.source.localeCompare(right.source))[0] || null;
}

export function buildRewardsEvidenceTargets(catalog) {
  const rewardsCatalog = catalog?.REWARDS_CATALOG;
  const welcomeBonuses = catalog?.PUBLIC_WELCOME_BONUSES;
  if (!rewardsCatalog || typeof rewardsCatalog !== "object" || Array.isArray(rewardsCatalog)) {
    throw new Error("public/data/catalog.json must publish REWARDS_CATALOG as an object");
  }
  if (!Array.isArray(welcomeBonuses)) {
    throw new Error("public/data/catalog.json must publish PUBLIC_WELCOME_BONUSES as an array");
  }
  const exactCandidates = deriveExactWelcomeBonusCandidates(rewardsCatalog, welcomeBonuses);
  return Object.entries(rewardsCatalog)
    .filter(([, row]) => row?.abstract !== true)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([cardName, rawRow]) => {
      const resolved = resolveRewardsCatalogRow(rewardsCatalog, cardName);
      const row = resolved?.row || rawRow;
      const inheritanceChain = resolved?.inheritanceChain || [cardName];
      const promoted = typeof rawRow?.source === "string"
        && rawRow.source.length > 0
        && typeof rawRow?.lastReviewed === "string"
        && /^\d{4}-\d{2}-\d{2}$/.test(rawRow.lastReviewed);
      const candidate = promoted ? null : chooseCandidateSource(exactCandidates[cardName]);
      const sourceUrl = promoted ? rawRow.source : candidate?.source || null;
      let urlPolicyStatus = "NO_SOURCE";
      let urlPolicyReason = null;
      let allowedHosts = [];
      if (sourceUrl) {
        try {
          allowedHosts = allowedHostsForRewardsSource(sourceUrl);
          urlPolicyStatus = "ALLOWED";
        } catch (error) {
          urlPolicyStatus = "DISALLOWED";
          urlPolicyReason = String(error?.message || error);
        }
      }
      const claims = extractModeledRewardsClaims(cardName, row);
      const requiredSourceRoles = [...new Set(claims.map((claim) => claim.metadata?.requiredSourceRole).filter(Boolean))].sort();
      const rowFactHash = stableHash({ cardName, inheritanceChain, resolvedRow: row });
      const sourcePolicyHash = stableHash({
        sourceUrl,
        allowedHosts,
        ownership: OFFICIAL_HOST_ATTESTATION_OWNERS,
      });
      return {
        cardName,
        cohort: promoted ? PROMOTED : candidate ? CANDIDATE : UNMATCHED,
        sourceOrigin: promoted ? "CATALOG_ROW" : candidate ? "PUBLIC_WELCOME_BONUSES_EXACT_RAW_NAME" : null,
        sourceUrl,
        exactRawName: candidate?.rawName || null,
        bonusId: candidate?.bonusId || null,
        catalogLastReviewed: promoted ? rawRow.lastReviewed : null,
        inheritanceChain,
        requiredSourceRoles,
        sourceRequirementPolicy: {
          distinctDocumentFloor: 1,
          rolesMayShareOneFactCompleteOfficialDocument: true,
          lifecycleNoticeRequiredOnlyWhenLifecycleFactsAreModeled: requiredSourceRoles.includes("LIFECYCLE_NOTICE"),
        },
        rowFactHash,
        allowedHosts,
        sourcePolicyHash,
        urlPolicyStatus,
        urlPolicyReason,
        claims,
        claimSetHash: stableHash(claims),
      };
    });
}

function observationFactSourceMatchesTarget(observation, target) {
  return Boolean(observation
    && observation.sourceUrl === target.sourceUrl
    && observation.rowFactHash === target.rowFactHash
    && observation.sourcePolicyHash === target.sourcePolicyHash);
}

function observationContentMatchesTarget(observation, target) {
  return observationFactSourceMatchesTarget(observation, target)
    && observation.claimSetHash === target.claimSetHash;
}

function observationMatchesTarget(observation, target) {
  return observationContentMatchesTarget(observation, target)
    && observation.algorithmVersion === REWARDS_EVIDENCE_ALGORITHM_VERSION;
}

export function replayRewardsEvidenceObservation(target, observation) {
  // A replay is never an acquisition: the re-read record's acquisition block is not carried.
  if (observation && Object.hasOwn(observation, "acquisition")) {
    const { acquisition: _acquisition, ...unaccounted } = observation;
    const replay = replayRewardsEvidenceObservation(target, unaccounted);
    return { ...replay, replayedFromObservationHash: observation == null ? null : stableHash(observation) };
  }
  const base = {
    cardName: target.cardName,
    cohort: target.cohort,
    sourceOrigin: target.sourceOrigin,
    sourceUrl: target.sourceUrl,
    claimSetHash: target.claimSetHash,
    rowFactHash: target.rowFactHash,
    sourcePolicyHash: target.sourcePolicyHash,
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    // Every replay outcome, refused or not, names the record it re-read.
    replayedFromAlgorithmVersion: typeof observation?.algorithmVersion === "string" ? observation.algorithmVersion : null,
    replayedFromObservationHash: observation == null ? null : stableHash(observation),
  };
  const missingResults = (reason) => target.claims.map((claim) => ({
    claimId: claim.id,
    status: "MISSING",
    reason,
  }));
  if (!observationFactSourceMatchesTarget(observation, target)) {
    return {
      ...base,
      observedAt: observation?.observedAt || null,
      fetchStatus: "SECURITY_BLOCKED",
      semanticStatus: "EVIDENCE_DEBT",
      semanticReason: "TARGET_CONTRACT_DRIFT",
      contentHash: null,
      evidenceCapture: null,
      identityProof: { status: "MISSING" },
      claimResults: missingResults("TARGET_CONTRACT_DRIFT"),
    };
  }
  if (observation.fetchStatus !== "OK" || !observation.evidenceCapture) {
    const reason = observation.fetchStatus === "OK"
      ? "CAPTURE_REPLAY_FAILED"
      : observation.semanticReason || observation.fetchStatus || "FETCH_DEBT";
    return {
      ...observation,
      ...base,
      semanticStatus: "EVIDENCE_DEBT",
      semanticReason: reason,
      identityProof: { status: "MISSING" },
      claimResults: missingResults(reason),
    };
  }
  try {
    const capture = decodeNormalizedEvidenceCapture(observation.evidenceCapture);
    const semantic = evaluateNormalizedRewardsCapture(target.cardName, target.claims, capture);
    return {
      ...observation,
      ...base,
      evidenceCapture: encodeNormalizedEvidenceCapture(capture),
      ...semantic,
    };
  } catch {
    return {
      ...observation,
      ...base,
      semanticStatus: "EVIDENCE_DEBT",
      semanticReason: "CAPTURE_REPLAY_FAILED",
      contentHash: null,
      evidenceCapture: null,
      identityProof: { status: "MISSING" },
      claimResults: missingResults("CAPTURE_REPLAY_FAILED"),
    };
  }
}

export function selectRewardsEvidenceAuditCandidates(targets, previous, options) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const freshnessMs = Math.max(1, Number(options.freshnessSlaDays) || 1) * 24 * 60 * 60 * 1000;
  function priority(target) {
    const observation = previous.get(target.cardName);
    const matches = observationMatchesTarget(observation, target);
    const observedAt = new Date(observation?.observedAt).getTime();
    const due = !matches || !Number.isFinite(observedAt) || now.getTime() - observedAt >= freshnessMs;
    if (target.cohort === PROMOTED) {
      const verified = matches && observation?.semanticStatus === "VERIFIED";
      return due || !verified ? 0 : 1;
    }
    if (target.cohort === CANDIDATE) return due ? 2 : 3;
    return 9;
  }
  return targets
    .filter((target) => target.sourceUrl && target.urlPolicyStatus === "ALLOWED")
    .filter((target) => !options.missingOnly || !previous.has(target.cardName))
    .filter((target) => (
      !options.cohort
      || target.cohort === (options.cohort === "promoted" ? PROMOTED : CANDIDATE)
    ))
    .filter((target) => (
      !options.only
      || target.cardName.toLowerCase().includes(options.only)
      || target.sourceUrl.toLowerCase().includes(options.only)
    ))
    .sort((left, right) => {
      const priorityOrder = priority(left) - priority(right);
      if (priorityOrder !== 0) return priorityOrder;
      const leftObservedAt = String(previous.get(left.cardName)?.observedAt || "");
      const rightObservedAt = String(previous.get(right.cardName)?.observedAt || "");
      const ageOrder = leftObservedAt.localeCompare(rightObservedAt);
      return ageOrder || left.cardName.localeCompare(right.cardName);
    })
    .slice(0, options.limit);
}

function conditionalRequestHeaders(previousObservation) {
  const headers = {};
  const values = [
    ["if-none-match", previousObservation?.etag],
    ["if-modified-since", previousObservation?.lastModified],
  ];
  for (const [name, value] of values) {
    if (typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\r\n]/.test(value)) {
      headers[name] = value;
    }
  }
  return headers;
}

function classifyHttpFailure(status) {
  if ([401, 403, 407, 409, 423, 429, 451].includes(status)) return "ACCESS_BLOCKED";
  if (status === 404 || status === 410) return "BROKEN";
  if (status >= 500) return "REMOTE_ERROR";
  return "HTTP_ERROR";
}

export async function fetchRewardsEvidenceObservation(target, timeoutMs, options = {}) {
  const accounted = options.accounted ?? null;
  if (accounted !== null && (typeof accounted.hop !== "function" || typeof accounted.transportScope !== "function"
    || ["requestImpl", "resolver", "now", "pdfExtractor", "pdfOptions", "maxBytes", "allowedHosts"]
      .some((name) => options[name] !== undefined) || options.previousObservation != null)) {
    throw Object.assign(new Error("ACQUISITION_FETCH_INJECTION_REFUSED: an accounted fetch takes no injected transport, "
      + "clock, extractor, bound or conditional parent"), { code: "ACQUISITION_FETCH_INJECTION_REFUSED" });
  }
  const now = options.now || (() => new Date());
  const observedAt = now().toISOString();
  // An accounted fetch times each hop from its own admission instead.
  const controller = new AbortController();
  const timer = accounted === null ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const base = {
    cardName: target.cardName,
    cohort: target.cohort,
    sourceOrigin: target.sourceOrigin,
    sourceUrl: target.sourceUrl,
    claimSetHash: target.claimSetHash,
    rowFactHash: target.rowFactHash,
    sourcePolicyHash: target.sourcePolicyHash,
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    observedAt,
  };
  try {
    // Only the transport runs inside an accounted run's guard; evaluation (a PDF's extractor
    // process included) runs after it is restored.
    const result = accounted !== null
      ? await accounted.transportScope(() => requestEvidenceThroughAccountedHops(target.sourceUrl, {
        accounted, allowedHosts: new Set(target.allowedHosts || []), maxBytes: MAX_RESPONSE_BYTES,
      }))
      : await requestEvidenceWithReviewedRedirects(target.sourceUrl, {
        resolver: options.resolver,
        requestImpl: options.requestImpl,
        allowedHosts: options.allowedHosts || new Set(target.allowedHosts || []),
        maxBytes: options.maxBytes || MAX_RESPONSE_BYTES,
        requestHeaders: conditionalRequestHeaders(options.previousObservation),
        signal: controller.signal,
      });
    const { response } = result;
    // An accounted observation is the instant its final response completed, inside its admission.
    if (accounted !== null) base.observedAt = result.receivedAt;
    if (response.status === 304
      && options.previousObservation
      && observationMatchesTarget(options.previousObservation, target)
      && options.previousObservation.evidenceCapture) {
      // A revalidation is not an acquisition: it never carries the parent's acquisition block.
      const { acquisition: _revalidatedAcquisition, ...replayed } = replayRewardsEvidenceObservation(target, options.previousObservation);
      return {
        ...replayed,
        ...base,
        fetchStatus: "OK",
        httpStatus: 304,
        finalUrl: redactRewardsObservationUrl(result.finalUrl),
        finalHost: new URL(result.finalUrl).hostname,
        redirectCount: result.redirectCount,
        redirectHosts: result.redirectHosts,
        conditionalRevalidation: "NOT_MODIFIED",
      };
    }
    if (response.status < 200 || response.status >= 300) {
      return {
        ...base,
        fetchStatus: classifyHttpFailure(response.status),
        semanticStatus: "EVIDENCE_DEBT",
        semanticReason: `HTTP_${response.status}`,
        httpStatus: response.status,
        finalUrl: redactRewardsObservationUrl(result.finalUrl),
        redirectCount: result.redirectCount,
        redirectHosts: result.redirectHosts,
        contentType: response.headers?.["content-type"] || null,
        contentHash: null,
        identityProof: { status: "MISSING" },
        claimResults: target.claims.map((claim) => ({
          claimId: claim.id,
          status: "MISSING",
          reason: `HTTP_${response.status}`,
        })),
      };
    }
    const encoding = String(response.headers?.["content-encoding"] || "identity").toLowerCase();
    const body = decodeEvidenceBody(response.body, encoding, MAX_RESPONSE_BYTES);
    const contentType = response.headers?.["content-type"] || "";
    const semanticWithCapture = evaluateRewardsSemanticEvidence(target.cardName, target.claims, body, contentType, {
      includeNormalizedCapture: true,
      pdfExtractor: options.pdfExtractor,
      pdfOptions: options.pdfOptions,
    });
    const { normalizedCapture, ...semantic } = semanticWithCapture;
    const evidenceCapture = normalizedCapture ? encodeNormalizedEvidenceCapture(normalizedCapture) : null;
    return {
      ...base,
      fetchStatus: "OK",
      httpStatus: response.status,
      finalUrl: redactRewardsObservationUrl(result.finalUrl),
      finalHost: new URL(result.finalUrl).hostname,
      redirectCount: result.redirectCount,
      redirectHosts: result.redirectHosts,
      contentType,
      contentBytes: body.length,
      etag: response.headers?.etag || null,
      lastModified: response.headers?.["last-modified"] || null,
      evidenceCapture,
      ...semantic,
    };
  } catch (error) {
    if (isAcquisitionAccountingError(error)) throw error;
    const message = String(error?.message || "");
    const fetchStatus = message.startsWith("SECURITY_BLOCKED:")
      ? "SECURITY_BLOCKED"
      : message.startsWith("REDIRECT_LIMIT:")
        ? "REDIRECT_LIMIT"
        : message.startsWith("RESPONSE_TOO_LARGE:")
          ? "RESPONSE_TOO_LARGE"
          : message.startsWith("UNSUPPORTED_ENCODING:")
            ? "UNSUPPORTED_ENCODING"
          : error?.name === "AbortError"
            ? "TIMEOUT"
            : "NETWORK_ERROR";
    return {
      ...base,
      fetchStatus,
      semanticStatus: "EVIDENCE_DEBT",
      semanticReason: fetchStatus,
      httpStatus: null,
      finalUrl: null,
      contentType: null,
      contentHash: null,
      errorClass: String(error?.name || "Error").slice(0, 80),
      identityProof: { status: "MISSING" },
      claimResults: target.claims.map((claim) => ({
        claimId: claim.id,
        status: "MISSING",
        reason: fetchStatus,
      })),
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export function sanitizeRewardsObservationForStorage(observation) {
  const finalUrl = observation?.finalUrl;
  if (typeof finalUrl !== "string" || finalUrl.length === 0) return { ...observation };
  const normalizedFinalUrl = redactRewardsObservationUrl(finalUrl);
  return {
    ...observation,
    finalUrl: normalizedFinalUrl,
    finalHost: new URL(normalizedFinalUrl).hostname,
  };
}

export function writeRewardsEvidenceArtifactAtomically(filePath, artifact) {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  const parentStat = fs.lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error("Rewards evidence directory must be a regular directory");
  }
  let mode = 0o644;
  if (fs.existsSync(target)) {
    const currentStat = fs.lstatSync(target);
    if (!currentStat.isFile() || currentStat.isSymbolicLink()) {
      throw new Error("Refusing to replace a symlinked rewards evidence artifact");
    }
    mode = currentStat.mode & 0o777;
  }
  const temporaryPath = path.join(
    parent,
    "." + path.basename(target) + "." + process.pid + "." + crypto.randomUUID() + ".tmp",
  );
  const bytes = Buffer.from(JSON.stringify(artifact, null, 2) + "\n", "utf8");
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", mode);
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, target);
    const directoryDescriptor = fs.openSync(parent, "r");
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
}

async function mapWithConcurrency(values, concurrency, callback) {
  const results = new Array(values.length);
  let cursor = 0;
  async function worker() {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await callback(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  return results;
}

function readRewardsSurfaceContract() {
  const contract = JSON.parse(fs.readFileSync(CONTRACT_PATH, "utf8"));
  const surface = contract?.surfaces?.find((candidate) => candidate.id === "REWARDS_CATALOG");
  if (!surface) throw new Error("surface contract must include REWARDS_CATALOG");
  return surface;
}

export function getRewardsSurfaceContractHash() {
  return stableHash(readRewardsSurfaceContract());
}

function readFreshnessSlaDays() {
  const surface = readRewardsSurfaceContract();
  const tightDays = Number(surface?.freshness?.tightDays);
  if (!Number.isFinite(tightDays) || tightDays <= 0) {
    throw new Error("REWARDS_CATALOG contract must declare a positive tight freshness SLA");
  }
  return tightDays;
}

function readExistingArtifactBytes() {
  if (!fs.existsSync(OBSERVATIONS_PATH)) return null;
  const stat = fs.lstatSync(OBSERVATIONS_PATH);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error("Rewards evidence artifact must be a regular non-symlink file");
  }
  return fs.readFileSync(OBSERVATIONS_PATH);
}

function readExistingArtifact() {
  const bytes = readExistingArtifactBytes();
  return bytes ? JSON.parse(bytes) : null;
}

function isSha256(value) {
  return /^[a-f0-9]{64}$/.test(String(value || ""));
}

function validateVerifiedObservation(observation, target, errors) {
  if (observation.fetchStatus !== "OK") return false;
  if (observation.semanticStatus !== "VERIFIED") return false;
  if (!isSha256(observation.contentHash)) {
    errors.push(`verified observation has invalid contentHash: ${target.cardName}`);
    return false;
  }
  let replay;
  try {
    const capture = decodeNormalizedEvidenceCapture(observation.evidenceCapture);
    replay = evaluateNormalizedRewardsCapture(target.cardName, target.claims, capture);
  } catch (error) {
    errors.push(`verified observation capture cannot be replayed: ${target.cardName}: ${String(error?.message || error)}`);
    return false;
  }
  if (replay.semanticStatus !== "VERIFIED"
    || replay.contentHash !== observation.contentHash
    || canonicalJson(replay.identityProof) !== canonicalJson(observation.identityProof)
    || canonicalJson(replay.claimResults) !== canonicalJson(observation.claimResults)) {
    errors.push(`verified observation differs from immutable capture replay: ${target.cardName}`);
    return false;
  }
  const expectedIdentityTerms = identityTerms(target.cardName);
  const expectedMinimumIdentityTerms = expectedIdentityTerms.length;
  const expectedExactPhrase = normalizeEvidenceText(target.cardName);
  const expectedRequiresExactPhrase = expectedIdentityTerms.length < 2;
  const identityProof = observation.identityProof;
  const identityTermResults = Array.isArray(identityProof?.termResults) ? identityProof.termResults : [];
  const exactPhraseProof = identityProof?.exactPhraseProof;
  if (identityProof?.status !== "PROVED"
    || canonicalJson(identityProof.expectedTerms) !== canonicalJson(expectedIdentityTerms)
    || identityProof.minimumTerms !== expectedMinimumIdentityTerms
    || identityProof.requiresExactPhrase !== expectedRequiresExactPhrase
    || canonicalJson(identityProof.matchedTerms) !== canonicalJson(identityTermResults.map((result) => result?.term))
    || identityTermResults.length !== expectedMinimumIdentityTerms
    || (expectedRequiresExactPhrase && (
      exactPhraseProof?.status !== "PROVED"
      || exactPhraseProof.phrase !== expectedExactPhrase
      || typeof exactPhraseProof.excerpt !== "string"
      || !isSha256(exactPhraseProof.excerptHash)
      || sha256(exactPhraseProof.excerpt) !== exactPhraseProof.excerptHash
      || tokenOccurrenceIndexes(normalizeEvidenceText(exactPhraseProof.excerpt), expectedExactPhrase).length === 0
    ))) {
    errors.push("verified observation lacks product identity proof: " + target.cardName);
    return false;
  }
  for (const result of identityTermResults) {
    if (!expectedIdentityTerms.includes(result?.term)
      || result.status !== "PROVED"
      || typeof result.excerpt !== "string"
      || !isSha256(result.excerptHash)
      || sha256(result.excerpt) !== result.excerptHash
      || tokenOccurrenceIndexes(normalizeEvidenceText(result.excerpt), result.term).length === 0) {
      errors.push("verified observation has invalid identity excerpt: " + target.cardName + "/" + result?.term);
      return false;
    }
  }
  const expectedClaimIds = target.claims.map((claim) => claim.id);
  const results = Array.isArray(observation.claimResults) ? observation.claimResults : [];
  const actualClaimIds = results.map((result) => result?.claimId);
  if (canonicalJson(actualClaimIds) !== canonicalJson(expectedClaimIds)) {
    errors.push("verified observation claim roster drift: " + target.cardName);
    return false;
  }
  const claimById = new Map(target.claims.map((claim) => [claim.id, claim]));
  for (const result of results) {
    const claim = claimById.get(result?.claimId);
    if (!claim || result.status !== "PROVED" || !isSha256(result.excerptHash) || typeof result.excerpt !== "string") {
      errors.push("verified observation lacks proof-ready claim evidence: " + target.cardName + "/" + result?.claimId);
      return false;
    }
    if (sha256(result.excerpt) !== result.excerptHash) {
      errors.push("verified observation excerpt hash mismatch: " + target.cardName + "/" + result.claimId);
      return false;
    }
    const unit = result.denominationProof;
    if (restrictedDenominationBinding(claim.metadata?.denomination)
      && (!unit || typeof unit.excerpt !== "string" || !isSha256(unit.excerptHash) || sha256(unit.excerpt) !== unit.excerptHash)) {
      errors.push("verified observation lacks restricted denomination proof: " + target.cardName + "/" + result.claimId);
      return false;
    }
    const reproved = proveRewardsEvidenceClaim(normalizeEvidenceText(result.excerpt), claim,
      unit ? { unitContext: normalizeEvidenceText(unit.excerpt) } : {});
    if (reproved.status !== "PROVED"
      || reproved.matchedAnchor !== result.matchedAnchor
      || reproved.matchedValueToken !== result.matchedValueToken) {
      errors.push("verified observation excerpt does not re-prove claim: " + target.cardName + "/" + result.claimId);
      return false;
    }
  }
  return results.length > 0;
}

export function validateRewardsEvidenceArtifact(artifact, catalog, options = {}) {
  // `catalog` is always today's catalog: qualification is judged against it.
  const targets = buildRewardsEvidenceTargets(catalog);
  const errors = [];
  const structuralErrors = [];
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const freshnessSlaDays = Number(options.freshnessSlaDays);
  const enforcePromotedGate = options.enforcePromotedGate === true;
  let requiredPromotedCardNames = null;
  if (options.requiredPromotedCardNames != null) {
    if (!Array.isArray(options.requiredPromotedCardNames)) {
      structuralErrors.push("requiredPromotedCardNames must be an array when supplied");
    } else {
      const normalized = options.requiredPromotedCardNames
        .filter((cardName) => typeof cardName === "string" && cardName.length > 0);
      if (
        normalized.length !== options.requiredPromotedCardNames.length
        || new Set(normalized).size !== normalized.length
      ) {
        structuralErrors.push("requiredPromotedCardNames must contain unique non-blank strings");
      }
      requiredPromotedCardNames = new Set(normalized);
    }
  }
  let acquisitionLedgerVerified = null;
  let acquisitionTest = false;
  const currentCatalogHash = stableHash(catalog.REWARDS_CATALOG);
  const surfaceContractHash = getRewardsSurfaceContractHash();
  const sourceRegistryHash = stableHash(targets.map((target) => ({
    cardName: target.cardName,
    sourcePolicyHash: target.sourcePolicyHash,
  })));
  // S3g (H1): an artifact that records the catalog it was written against is judged structurally
  // against that catalog (resolved content-addressed, fail closed); qualification stays against
  // today's catalog, so a changed row stops qualifying while the artifact stays valid.
  let structuralTargets = targets;
  let structuralCatalogHash = currentCatalogHash;
  let structuralRegistryHash = sourceRegistryHash;
  let targetContextVerified = null;
  let catalogChangedSinceGeneration = null;
  if (artifact && artifact.targetContext !== undefined) {
    const context = historicalTargetContext(artifact.targetContext, { algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
      currentCatalogBytes: options.currentCatalogBytes ?? null, catalogBytesBySha256: options.catalogBytesBySha256 ?? null });
    if (!context) {
      structuralErrors.push("targetContext cannot be resolved to the exact catalog bytes it names");
      targetContextVerified = false;
    } else {
      structuralTargets = context.targets;
      structuralCatalogHash = context.rewardsCatalogHash;
      structuralRegistryHash = context.sourceRegistryHash;
      targetContextVerified = true;
      catalogChangedSinceGeneration = context.rewardsCatalogHash !== currentCatalogHash || context.sourceRegistryHash !== sourceRegistryHash;
    }
  }
  const structuralTargetByName = new Map(structuralTargets.map((target) => [target.cardName, target]));
  if (!artifact) {
    structuralErrors.push("No rewards evidence artifact exists; run a bounded --write first");
  } else {
    if (artifact.schemaVersion !== 2) structuralErrors.push("schemaVersion must be 2");
    if (artifact.algorithmVersion === REWARDS_EVIDENCE_V5_ALGORITHM_VERSION) {
      // Historical evidence stays under its own identity: it is interpreted by the
      // pinned v5 closure (successor ledger), never re-validated or relabelled here.
      structuralErrors.push(`algorithmVersion ${REWARDS_EVIDENCE_V5_ALGORITHM_VERSION} is a historical evaluator identity; `
        + `current evidence requires ${REWARDS_EVIDENCE_ALGORITHM_VERSION}`);
    } else if (artifact.algorithmVersion !== REWARDS_EVIDENCE_ALGORITHM_VERSION) {
      structuralErrors.push("algorithmVersion does not match the current verifier");
    }
    if (artifact.surfaceContractHash !== surfaceContractHash) {
      structuralErrors.push("surfaceContractHash does not match the current REWARDS_CATALOG contract");
    }
    if (artifact.sourceRegistryHash !== structuralRegistryHash) {
      structuralErrors.push(artifact.targetContext !== undefined ? "sourceRegistryHash does not match the artifact's target context"
        : "sourceRegistryHash does not match the current governed source policy");
    }
    if (artifact.rewardsCatalogHash !== structuralCatalogHash) {
      structuralErrors.push(artifact.targetContext !== undefined ? "rewardsCatalogHash does not match the artifact's target context"
        : "rewardsCatalogHash does not match the current public catalog");
    }
    if (!Array.isArray(artifact.observations)) structuralErrors.push("observations must be an array");
    if (artifact.observationsHash !== stableHash(artifact.observations || [])) {
      structuralErrors.push("observationsHash does not match observations");
    }
    if (artifact.catalogDebtHash !== stableHash(artifact.catalogDebt || [])) {
      structuralErrors.push("catalogDebtHash does not match catalogDebt");
    }
    if (classifyRewardsEvidenceArtifact(artifact).kind === "RECONCILED"
      || options.historyParentArtifact !== undefined) {
      const history = validateReconciledRewardsEvidenceHistory({
        artifact,
        parentArtifact: options.historyParentArtifact,
        parentArtifactHash: options.historyParentArtifactHash,
        targets: options.historyTargets || structuralTargets.map((target) => ({
          ...target, algorithmVersion: artifact.algorithmVersion,
        })),
        acquisitionLedger: options.acquisitionLedger || null,
        acceptTestAcquisition: options.acceptTestAcquisition === true,
        currentCatalogBytes: options.currentCatalogBytes ?? null,
        catalogBytesBySha256: options.catalogBytesBySha256 ?? null,
        // S3h (C-2): the history store beside the artifact's own root (default: this repository's).
        historyBytesBySha256: options.historyBytesBySha256 ?? null,
        historyStorePaths: options.historyStorePaths ?? [DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE],
      });
      structuralErrors.push(...history.errors.map((error) => "reconciled history: " + error));
      acquisitionLedgerVerified = history.acquisitionLedgerVerified ?? null;
      acquisitionTest = history.acquisitionTest ?? false;
      // A write proves its own acquisitions against the ledger before anything is written.
      if (options.requireAcquisitionLedgerVerification === true && acquisitionLedgerVerified !== null
        && !(history.acquisitionLedgerChecked && (history.acquisitionLedgerVerified === true
          || (history.acquisitionTest && options.acceptTestAcquisition === true)))) {
        structuralErrors.push("acquisition ledger verification is required and did not pass");
      }
    } else if ((artifact.observations || []).some((observation) => observation && Object.hasOwn(observation, "acquisition"))) {
      structuralErrors.push("acquisition blocks are carried only by a reconciled artifact");
    }
  }

  const observations = Array.isArray(artifact?.observations) ? artifact.observations : [];
  const observationByName = new Map();
  for (const observation of observations) {
    const cardName = String(observation?.cardName || "");
    const target = structuralTargetByName.get(cardName);
    if (!target) {
      structuralErrors.push(`observation card is not in the current catalog: ${cardName}`);
      continue;
    }
    if (observationByName.has(cardName)) {
      structuralErrors.push(`duplicate observation card: ${cardName}`);
      continue;
    }
    observationByName.set(cardName, observation);
    if (!observationMatchesTarget(observation, target)) {
      structuralErrors.push(`observation source, row, policy, algorithm, or claim roster drift: ${cardName}`);
    }
    if (!VALID_FETCH_STATUSES.has(observation.fetchStatus)) {
      structuralErrors.push(`invalid fetchStatus for ${cardName}`);
    }
    if (!Number.isFinite(new Date(observation.observedAt).getTime())) {
      structuralErrors.push(`invalid observedAt for ${cardName}`);
    }
    if (observation.contentHash != null && !isSha256(observation.contentHash)) {
      structuralErrors.push("invalid contentHash for " + cardName);
    }
    if (observation.finalUrl != null) {
      try {
        if (redactRewardsObservationUrl(observation.finalUrl) !== observation.finalUrl) {
          structuralErrors.push("finalUrl must omit query strings and fragments: " + cardName);
        }
        const finalUrl = assertAllowedRewardsEvidenceUrl(observation.finalUrl, new Set(target.allowedHosts));
        if (observation.finalHost !== finalUrl.hostname) {
          structuralErrors.push("finalHost does not match finalUrl: " + cardName);
        }
        const redirectHosts = Array.isArray(observation.redirectHosts) ? observation.redirectHosts : [];
        if (redirectHosts.length !== Number(observation.redirectCount) + 1
          || redirectHosts.at(-1) !== finalUrl.hostname
          || redirectHosts.some((host) => !target.allowedHosts.includes(host))) {
          structuralErrors.push("redirect chain violates the source-specific host policy: " + cardName);
        }
      } catch {
        structuralErrors.push("invalid or unapproved finalUrl for " + cardName);
      }
    }
  }

  const promotedTargets = targets.filter((target) => target.cohort === PROMOTED);
  const candidateTargets = targets.filter((target) => target.cohort === CANDIDATE);
  const unmatchedTargets = targets.filter((target) => target.cohort === UNMATCHED);
  const expectedCatalogDebt = buildCatalogDebt(structuralTargets, observationByName);
  if (artifact && canonicalJson(artifact.catalogDebt || []) !== canonicalJson(expectedCatalogDebt)) {
    structuralErrors.push("catalogDebt does not enumerate the current candidate and unmatched debt exactly");
  }
  const promotedDebt = [];
  let verifiedPromotedCount = 0;
  let verifiedCandidateCount = 0;
  for (const target of promotedTargets) {
    const observation = observationByName.get(target.cardName);
    const debt = [];
    if (target.urlPolicyStatus !== "ALLOWED") debt.push(target.urlPolicyReason || "source URL violates policy");
    if (!observation) {
      debt.push("missing observation");
    } else {
      const observedAt = new Date(observation.observedAt);
      if (
        Number.isFinite(freshnessSlaDays)
        && now.getTime() - observedAt.getTime() > freshnessSlaDays * 24 * 60 * 60 * 1000
      ) debt.push(`observation exceeds ${freshnessSlaDays}-day SLA`);
      if (observedAt.getTime() - now.getTime() > MAX_FUTURE_SKEW_MS) debt.push("observation is future-dated");
      if (!observationMatchesTarget(observation, target)) {
        debt.push("observation does not match current source, row, policy, algorithm, and claim roster");
      }
      const proofErrors = [];
      const verified = validateVerifiedObservation(observation, target, proofErrors);
      if (!verified) debt.push(...(proofErrors.length ? proofErrors : [
        `fetch=${observation.fetchStatus} semantic=${observation.semanticStatus}`,
      ]));
    }
    if (debt.length === 0) {
      verifiedPromotedCount += 1;
    } else {
      promotedDebt.push({
        cardName: target.cardName,
        debt,
        proposal: {
          category: observation?.fetchStatus === "BROKEN"
            ? "REPLACEMENT_SOURCE"
            : "WATCHER_MISS",
          owner: "catalog-daily-investigator",
          workflowPhase: "RESEARCH",
          autoPromotion: false,
        },
      });
    }
  }
  for (const target of candidateTargets) {
    const observation = observationByName.get(target.cardName);
    if (observation) {
      const ignoredCandidateProofErrors = [];
      if (validateVerifiedObservation(observation, target, ignoredCandidateProofErrors)) {
        verifiedCandidateCount += 1;
      }
    }
  }

  const promotedDebtByName = new Map(promotedDebt.map((entry) => [entry.cardName, entry]));
  let releaseEligibleDebtCount = 0;
  if (enforcePromotedGate) {
    errors.push(...structuralErrors);
    if (requiredPromotedCardNames === null) {
      releaseEligibleDebtCount = promotedDebt.length;
      for (const entry of promotedDebt) {
        errors.push(`promoted rewards evidence debt for ${entry.cardName}: ${entry.debt.join("; ")}`);
      }
    } else {
      if (requiredPromotedCardNames.size === 0) {
        errors.push("release-eligible rewards evidence set must not be empty");
      }
      const promotedNames = new Set(promotedTargets.map((target) => target.cardName));
      for (const cardName of [...requiredPromotedCardNames].sort()) {
        if (!promotedNames.has(cardName)) {
          releaseEligibleDebtCount += 1;
          errors.push(`release-eligible rewards row is not catalog-reviewed: ${cardName}`);
          continue;
        }
        const entry = promotedDebtByName.get(cardName);
        if (entry) {
          releaseEligibleDebtCount += 1;
          errors.push(`release-eligible rewards evidence debt for ${cardName}: ${entry.debt.join("; ")}`);
        }
      }
    }
  }
  const catalogDebt = targets
    .filter((target) => target.cohort !== PROMOTED)
    .map((target) => ({
      cardName: target.cardName,
      cohort: target.cohort,
      candidateSource: target.sourceUrl,
      candidateStatus: target.cohort === CANDIDATE
        ? observationByName.get(target.cardName)?.semanticStatus || "NOT_OBSERVED"
        : "NO_EXACT_RAW_NAME_SOURCE",
    }));
  return {
    errors,
    structuralErrors,
    rewardsCatalogHash: currentCatalogHash,
    surfaceContractHash,
    sourceRegistryHash,
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    freshnessSlaDays: Number.isFinite(freshnessSlaDays) ? freshnessSlaDays : null,
    totalRowCount: targets.length,
    promotedRowCount: promotedTargets.length,
    verifiedPromotedCount,
    promotedDebtCount: promotedDebt.length,
    releaseEligibleRowCount: requiredPromotedCardNames?.size ?? promotedTargets.length,
    releaseEligibleDebtCount,
    nonReleaseEligiblePromotedDebtCount: Math.max(
      0,
      promotedDebt.length - releaseEligibleDebtCount,
    ),
    exactCandidateDebtCount: candidateTargets.length,
    semanticallyVerifiedCandidateDebtCount: verifiedCandidateCount,
    unmatchedDebtCount: unmatchedTargets.length,
    observedRowCount: observationByName.size,
    remainingPromotedObservationCount: promotedTargets.filter((target) => !observationByName.has(target.cardName)).length,
    promotedDebt,
    catalogDebt,
    // Recomputed on this call, never read from the artifact: true only when every acquisition block
    // verified against the approved ledger now; false when not verified (CI has no ledger); null
    // when the artifact carries none. Structural validation alone is never promotion proof.
    acquisitionLedgerVerified,
    acquisitionTest,
    // Present only for an artifact that records its target context.
    ...(targetContextVerified !== null ? { targetContextVerified, catalogChangedSinceGeneration } : {}),
  };
}

function buildCatalogDebt(targets, observationByName) {
  return targets
    .filter((target) => target.cohort !== PROMOTED)
    .map((target) => ({
      cardName: target.cardName,
      cohort: target.cohort,
      sourceOrigin: target.sourceOrigin,
      candidateSource: target.sourceUrl,
      exactRawName: target.exactRawName,
      bonusId: target.bonusId,
      urlPolicyStatus: target.urlPolicyStatus,
      semanticStatus: target.cohort === CANDIDATE
        ? observationByName.get(target.cardName)?.semanticStatus || "NOT_OBSERVED"
        : "NO_EXACT_RAW_NAME_SOURCE",
      proposal: {
        category: observationByName.get(target.cardName)?.fetchStatus === "BROKEN"
          ? "REPLACEMENT_SOURCE"
          : "WATCHER_MISS",
        owner: "catalog-daily-investigator",
        workflowPhase: "RESEARCH",
        autoPromotion: false,
      },
      promotionPolicy: "Candidate evidence never mutates or promotes a catalog row automatically",
    }));
}

/**
 * The audit's real operations. The canonical entry writes the canonical observations file; a
 * caller of the construction (the offline TEST acquisition) supplies its own writer and logs.
 */
export function rewardsEvidenceAuditOperations({
  writeArtifact,
  log = (message) => console.log(message),
  logError = (message) => console.error(message),
  setExitCode = (code) => { process.exitCode = code; },
}) {
  if (typeof writeArtifact !== "function") throw new TypeError("the audit operations need an artifact writer");
  return {
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    allowedHosts: REWARDS_EVIDENCE_ALLOWED_HOSTS,
    hostAttestationOwners: OFFICIAL_HOST_ATTESTATION_OWNERS,
    defaultLimit: DEFAULT_LIMIT,
    maxRedirects: MAX_REDIRECTS,
    maxResponseBytes: MAX_RESPONSE_BYTES,
    maxResponseHeaderBytes: MAX_RESPONSE_HEADER_BYTES,
    stableHash,
    surfaceContractHash: getRewardsSurfaceContractHash,
    validateArtifact: validateRewardsEvidenceArtifact,
    observationFactSourceMatchesTarget,
    observationMatchesTarget,
    replayObservation: replayRewardsEvidenceObservation,
    selectCandidates: selectRewardsEvidenceAuditCandidates,
    fetchObservation: fetchRewardsEvidenceObservation,
    mapWithConcurrency,
    sanitizeObservation: sanitizeRewardsObservationForStorage,
    buildCatalogDebt,
    writeArtifact,
    log,
    logError,
    setExitCode,
  };
}

export async function runRewardsEvidenceAudit(options) {
  // TEST acquisition is reachable only through the construction, never through the entry that
  // writes the canonical observations file.
  if (options.accountedAcquisition?.test !== undefined || options.acceptTestAcquisition !== undefined
    || options.acquisitionLedger !== undefined || options.catalogBytes !== undefined || options.catalogBytesBySha256 !== undefined
    || options.historyStore !== undefined || options.historyStorePaths !== undefined || options.historyBytesBySha256 !== undefined) {
    throw new TypeError("TEST acquisition, ledger selection, catalog sources and history stores are not accepted by the canonical audit entry");
  }
  const preparationInputs = options.preparationInputs || null;
  if (preparationInputs && options.mode !== "prepare") {
    throw new TypeError("injected audit inputs are limited to non-writing prepare mode");
  }
  // The exact bytes of today's catalog: a reconciled generation records them as its target context.
  const catalogBytes = preparationInputs?.catalog ? null : fs.readFileSync(CATALOG_PATH);
  const catalog = preparationInputs?.catalog || JSON.parse(catalogBytes.toString("utf8"));
  const freshnessSlaDays = preparationInputs?.freshnessSlaDays || readFreshnessSlaDays();
  const targets = preparationInputs?.targets || buildRewardsEvidenceTargets(catalog);
  const releaseLock = options.mode === "write" || options.mode === "replay"
    ? acquireExclusiveEvidenceLock(OBSERVATIONS_LOCK_PATH)
    : null;
  try {
    const existing = preparationInputs?.existing === undefined
      ? readExistingArtifact()
      : preparationInputs.existing;
    const parentArtifactBytes = preparationInputs?.parentArtifactBytes
      || options.reconciliation?.parentArtifactBytes || (
        options.mode === "write" || options.mode === "replay" ? readExistingArtifactBytes() : null
      );
    // S3h (C-3): a write extends only a committed parent whose history is committed, so everything it
    // leaves uncommitted (the new canonical file and the parent's put) stays recoverable from HEAD.
    if ((options.mode === "write" || options.mode === "replay") && !preparationInputs && parentArtifactBytes) {
      const durability = rewardsEvidenceHistoryWriteDurabilityErrors({ artifactPath: OBSERVATIONS_PATH, parentBytes: parentArtifactBytes,
        storePath: DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE });
      if (durability.length > 0) {
        throw Object.assign(new TypeError("REWARDS_EVIDENCE_HISTORY_NOT_DURABLE: commit the canonical file and its history first: "
          + durability.join("; ")), { code: "REWARDS_EVIDENCE_HISTORY_NOT_DURABLE" });
      }
    }
    const constructionOptions = { ...options, generatedAt: options.generatedAt || new Date().toISOString(),
      ...(catalogBytes ? { catalogBytes } : {}),
      // The canonical entry uses only the repository's history store.
      historyStore: DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE,
      historyStorePaths: [DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE],
      // Injected prepare inputs (non-writing) may supply earlier generations' exact bytes from memory.
      ...(preparationInputs?.historyBytesBySha256 ? { historyBytesBySha256: preparationInputs.historyBytesBySha256 } : {}),
      // The approved ledger, read-only, when this machine has it: acquisition blocks are then
      // re-verified against it. Without it (CI) validation is structural and never promotion proof.
      acquisitionLedger: fs.existsSync(APPROVED_ACQUISITION_LEDGER) ? { path: APPROVED_ACQUISITION_LEDGER } : null };
    if (parentArtifactBytes) {
      const parserExecution = currentRewardsParserExecution();
      constructionOptions.reconciliation = {
        ...(constructionOptions.reconciliation || {}),
        parentArtifactBytes,
        policy: parserExecution ? resolveGovernedRewardsEvidencePolicy({
          parentObservations: existing?.observations || [],
          targets: targets.map((target) => ({ ...target, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION })),
          parserExecution,
        }) : null,
      };
    }
    const operations = preparationInputs?.operations || rewardsEvidenceAuditOperations({
      writeArtifact: (artifact) => writeRewardsEvidenceArtifactAtomically(OBSERVATIONS_PATH, artifact),
    });
    const result = await runRewardsEvidenceAuditConstruction({
      options: constructionOptions,
      catalog,
      freshnessSlaDays,
      targets: targets.map((target) => ({ ...target, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION })),
      existing,
      operations,
    });
    // S3h (C-3): the adoption prerequisite. Every history file the canonical lineage uses is committed
    // at HEAD with exactly these bytes (tracking alone is not enough).
    if (options.mode === "check" && !preparationInputs) {
      const bytes = fs.existsSync(OBSERVATIONS_PATH) ? readExistingArtifactBytes() : null;
      const historyErrors = bytes ? rewardsEvidenceHistoryCommitErrors({ artifactBytes: bytes, storePath: DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE }) : [];
      for (const error of historyErrors) operations.logError("- " + error);
      if (historyErrors.length > 0) {
        operations.setExitCode(1);
        result.errors.push(...historyErrors);
      }
    }
    return result;
  } finally {
    if (releaseLock) releaseLock();
  }
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    await runRewardsEvidenceAudit(parseRewardsEvidenceAuditArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}
