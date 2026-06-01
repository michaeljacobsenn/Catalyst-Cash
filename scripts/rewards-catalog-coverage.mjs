import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.cwd();
const CATALOG_PATHS = [
  path.join(ROOT, "public/data/catalog.json"),
  path.join(ROOT, "site/data/catalog.json"),
];
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNUP_BONUS_FRESH_DAYS = 90;
const PUBLIC_WELCOME_BONUS_FRESH_DAYS = 45;

export function getCurrentQuarter(referenceDate = new Date()) {
  const year = referenceDate.getUTCFullYear();
  const quarter = Math.floor(referenceDate.getUTCMonth() / 3) + 1;
  return `${year}-Q${quarter}`;
}

export function getNextQuarter(referenceDate = new Date()) {
  const year = referenceDate.getUTCFullYear();
  const quarter = Math.floor(referenceDate.getUTCMonth() / 3) + 1;
  const nextQuarter = quarter === 4 ? 1 : quarter + 1;
  const nextYear = quarter === 4 ? year + 1 : year;
  return `${nextYear}-Q${nextQuarter}`;
}

function parseArgs(argv) {
  const args = { date: new Date() };
  for (const arg of argv) {
    if (arg.startsWith("--date=")) {
      const value = arg.slice("--date=".length);
      const parsed = new Date(`${value}T00:00:00.000Z`);
      if (!Number.isFinite(parsed.getTime())) {
        throw new Error(`Invalid --date value: ${value}`);
      }
      args.date = parsed;
    }
  }
  return args;
}

function parseDate(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function daysBetween(left, right) {
  return Math.max(0, Math.floor((right.getTime() - left.getTime()) / DAY_MS));
}

function readCatalog(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return { raw, payload: JSON.parse(raw) };
}

function assertCatalogsMatch(catalogs, errors) {
  if (catalogs.length < 2) return;
  const first = JSON.stringify(catalogs[0].payload);
  for (const catalog of catalogs.slice(1)) {
    if (JSON.stringify(catalog.payload) !== first) {
      errors.push(`${catalog.filePath} does not match ${catalogs[0].filePath}`);
    }
  }
}

function signupBonusIsActive(entry, referenceDate) {
  const startsAt = parseDate(entry?.startsAt);
  const endsAt = parseDate(entry?.endsAt);
  if (startsAt && startsAt > referenceDate) return false;
  if (endsAt && endsAt < referenceDate) return false;
  return true;
}

function validateCatalogCoverage(catalog, filePath, referenceDate, errors) {
  const currentQuarter = getCurrentQuarter(referenceDate);
  const nextQuarter = getNextQuarter(referenceDate);
  const rewardsCatalog = catalog?.REWARDS_CATALOG;
  if (!rewardsCatalog || typeof rewardsCatalog !== "object") {
    errors.push(`${filePath} is missing REWARDS_CATALOG`);
    return;
  }

  for (const [cardName, rules] of Object.entries(rewardsCatalog)) {
    if (!rules || typeof rules !== "object") continue;

    if (Number(rules.rotating) === 5) {
      const calendar = rules.rotatingCalendar;
      if (!calendar || typeof calendar !== "object" || Array.isArray(calendar)) {
        errors.push(`${cardName} has rotating: 5 but no rotatingCalendar`);
      } else {
        const current = calendar[currentQuarter];
        const next = calendar[nextQuarter];
        if (!current || !Array.isArray(current.categories) || current.categories.length === 0) {
          errors.push(`${cardName} is missing current ${currentQuarter} rotating categories`);
        }
        if (!next) {
          errors.push(`${cardName} is missing next ${nextQuarter} rotating calendar entry`);
        } else if (
          (!Array.isArray(next.categories) || next.categories.length === 0) &&
          next.status !== "tba"
        ) {
          errors.push(`${cardName} next ${nextQuarter} entry must have categories or status: "tba"`);
        }
      }
    }

    if (Array.isArray(rules.signupBonusCalendar)) {
      rules.signupBonusCalendar.forEach((entry, index) => {
        if (!signupBonusIsActive(entry, referenceDate)) return;
        const verifiedAt = parseDate(entry?.verifiedAt);
        if (!verifiedAt) {
          errors.push(`${cardName}.signupBonusCalendar[${index}] active entry is missing verifiedAt`);
          return;
        }
        const ageDays = daysBetween(verifiedAt, referenceDate);
        if (ageDays > SIGNUP_BONUS_FRESH_DAYS) {
          errors.push(`${cardName}.signupBonusCalendar[${index}] verifiedAt is ${ageDays}d old`);
        }
      });
    }
  }

  const publicWelcomeBonuses = catalog?.PUBLIC_WELCOME_BONUSES;
  if (publicWelcomeBonuses != null) {
    if (!Array.isArray(publicWelcomeBonuses)) {
      errors.push(`${filePath} PUBLIC_WELCOME_BONUSES must be an array`);
    } else {
      publicWelcomeBonuses.forEach((entry, index) => {
        if (!signupBonusIsActive(entry, referenceDate)) return;
        const field = `${filePath} PUBLIC_WELCOME_BONUSES[${index}]`;
        const verifiedAt = parseDate(entry?.verifiedAt);
        if (!verifiedAt) {
          errors.push(`${field} active entry is missing verifiedAt`);
          return;
        }
        const ageDays = daysBetween(verifiedAt, referenceDate);
        if (ageDays > PUBLIC_WELCOME_BONUS_FRESH_DAYS) {
          errors.push(`${field} verifiedAt is ${ageDays}d old`);
        }
        if (typeof entry?.source !== "string" || !entry.source.trim()) {
          errors.push(`${field} active entry is missing source`);
        }
      });
    }
  }
}

export function runCoverageCheck({ referenceDate = new Date(), catalogPaths = CATALOG_PATHS } = {}) {
  const catalogs = catalogPaths.map((filePath) => ({ filePath, ...readCatalog(filePath) }));
  const errors = [];
  assertCatalogsMatch(catalogs, errors);
  catalogs.forEach((catalog) => validateCatalogCoverage(catalog.payload, catalog.filePath, referenceDate, errors));
  return errors;
}

const executedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (executedDirectly) {
  const { date } = parseArgs(process.argv.slice(2));
  const errors = runCoverageCheck({ referenceDate: date });
  if (errors.length > 0) {
    console.error("Rewards catalog coverage failed:");
    errors.forEach((error) => console.error(`- ${error}`));
    process.exit(1);
  }
  console.log(`Rewards catalog coverage passed for ${CATALOG_PATHS.length} catalogs (${getCurrentQuarter(date)} current).`);
}
