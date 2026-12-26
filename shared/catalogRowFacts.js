// Which parts of a catalog row are facts that an official page has to state.
//
// The Mac job asks its two readers about exactly these facts, and the Worker refuses an approval that
// does not cover them, so both sides must use this one list.

// Names, addresses, dates we set ourselves and our own estimates. Everything else on a row is either a
// fact or a condition attached to one.
const NOT_FACTS = new Set([
  "abstract", "aliases", "availability", "cardMatchers", "cardName", "cardStatus", "currency",
  "currentDistinctProductSource", "discontinuedAt", "endsAtInstant", "evidenceStatus", "historicalSource", "id",
  "issuer", "lastReviewed", "limitedTime", "notes", "pointValuation", "retirementSource", "rewardCurrency", "source",
  "supersedesId", "supportingSources", "title", "variantOf", "verifiedAt",
]);
const CONDITIONS = new Set([
  "categories", "category", "directOnly", "merchantBrands", "merchantTypes", "merchants", "portalOnly", "portalPrograms",
]);
const STATED_TRUTHS = new Set(["instantOffer", "isVariableOffer"]);
// What a brand new row may carry besides facts: who and what it is about, and its own bookkeeping. The
// rest of NOT_FACTS (an estimate, a status, another product's address) was never checked by anyone.
const NEW_ROW_LABELS = new Set([
  "cardMatchers", "cardName", "currency", "id", "issuer", "lastReviewed", "limitedTime", "notes", "rewardCurrency",
  "source", "title", "verifiedAt",
]);

/** Whether a fact is an earning rate: a bare category on a card, or a rule's own rate. */
export const isRate = (path) => (!path.includes(".") && !/^(?:annualFee|endsAt|startsAt|instantOffer|isVariableOffer|link|rewardAmount|spendRequired|spendWindowDays)$/.test(path))
  || /\.(?:multiplier|rate)$/.test(path);

const isObject = (value) => Boolean(value) && typeof value === "object";

function isStatedFact(path, value) {
  const key = path.split(".").at(-1);
  return typeof value === "number" || path === "endsAt" || path === "startsAt" || key === "period"
    || path.startsWith("capPeriods.") || (STATED_TRUTHS.has(path) && value === true);
}

const capAmount = (cap) => (typeof cap === "number" ? cap : cap?.amount);

/**
 * The spending limits the row records for this rate, so a page that states a limit can still prove it.
 * A general rate only ever has its own: a limit recorded for groceries says nothing about it.
 */
function limitsFor(row, path, capKey) {
  const own = capAmount(row.caps?.[capKey || path]);
  if (typeof own === "number") return [own];
  return path === "catch-all" ? [] : Object.values(row.caps || {}).map(capAmount).filter((amount) => typeof amount === "number");
}

/**
 * Every fact on a row, by dotted path. A rate carries its categories, merchants and booking conditions,
 * so a page can only confirm the rate together with what it applies to.
 */
export function rowFacts(section, row, { quarter } = {}) {
  if (section === "CANCELLATION_LINKS") return [{ path: "link", value: row }];
  const facts = [];
  const unit = row.reward?.currency || row.rewardCurrency || row.currency;
  const add = (path, value, context, capKey) => {
    const limits = limitsFor(row, path, capKey);
    facts.push({ path, value, ...(context ? { appliesTo: context } : {}),
      ...(isRate(path) && limits.length > 0 ? { limits } : {}),
      ...(/(?:^rewardAmount|^reward\.amount)$/.test(path) ? { unit, ...(row.isVariableOffer === true ? { variable: true } : {}) } : {}) });
  };
  const walk = (value, path, context, capKey) => {
    if (!isObject(value)) {
      if (isStatedFact(path, value)) add(path, value, context, capKey);
      return;
    }
    const own = Object.fromEntries([...CONDITIONS].filter((name) => value[name] !== undefined).map((name) => [name, value[name]]));
    const about = Object.keys(own).length > 0 ? own : context;
    for (const [name, child] of Object.entries(value)) {
      if (NOT_FACTS.has(name) || CONDITIONS.has(name)) continue;
      walk(child, path ? `${path}.${name}` : name, about, value.capKey || capKey);
    }
  };
  const { rotatingCalendar, ...rest } = row;
  walk(rest, "", null, null);
  // What a customer has to do to earn an incentive.
  for (const [index, task] of (row.qualification?.tasks || []).entries()) add(`qualification.tasks.${index}.title`, task.title, null);
  if (quarter && rotatingCalendar?.[quarter]?.categories?.length) {
    facts.push({ path: `rotatingCalendar.${quarter}.categories`, value: rotatingCalendar[quarter].categories });
  }
  return facts;
}

function rewardAmount(value, unit) {
  // A row with no amount is refused by the rules; it must not stop them.
  const number = Number(value).toLocaleString("en-US");
  if (unit === "CASH") return `$${number}`;
  return `${number} ${/MILES/.test(unit) ? "miles" : "points"}`;
}

/** The only note the job may write: made from the checked facts, so it can never contradict them. */
export function noteFor(section, row) {
  if (section === "PUBLIC_WELCOME_BONUSES") {
    const spend = row.spendRequired > 0
      ? ` after $${row.spendRequired.toLocaleString("en-US")} in purchases within ${row.spendWindowDays} days`
      : "";
    return `Official page shows ${rewardAmount(row.rewardAmount, row.rewardCurrency)}${spend}. Verify current terms and eligibility before applying.`;
  }
  return "Rates and fees match the official page on the checked date. Verify current terms before applying.";
}

/** The only title the job may give a new offer. */
export const titleFor = (row) => `${row.cardName} welcome bonus`;

/** Fields on a new row that no reader is asked about. A new row must not have any. */
export function unreviewedFields(section, row) {
  if (section === "CANCELLATION_LINKS") return [];
  const facts = new Set(rowFacts(section, row).map(({ path }) => path));
  const loose = [];
  const walk = (value, path) => {
    if (facts.has(path)) return;
    if (!isObject(value)) { loose.push(path); return; }
    // Conditions are read together with the rate in the same rule, so they need one there.
    const hasRate = [...facts].some((fact) => fact.startsWith(`${path}.`));
    for (const [name, child] of Object.entries(value)) {
      const at = path ? `${path}.${name}` : name;
      if (!path && NEW_ROW_LABELS.has(name)) continue;
      if (path && hasRate && CONDITIONS.has(name)) continue;
      walk(child, at);
    }
  };
  walk(row, "");
  return loose;
}
