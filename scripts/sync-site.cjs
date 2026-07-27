const fs = require("fs");
const path = require("path");

const {
  SITE_PAGES,
  applyAssetVersion,
  applySiteShell,
  assertGeneratedShell,
} = require("./site-generator.cjs");

const ROOT = path.join(__dirname, "..");
const PLAN_CATALOG_PATH = path.join(ROOT, "src/modules/planCatalog.js");
const SITE_ROOT = path.join(ROOT, "site");
const PUBLIC_DATA_ROOT = path.join(ROOT, "public/data");
const SITE_DATA_ROOT = path.join(SITE_ROOT, "data");

function getConstant(filePath, regex, fallback) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const match = content.match(regex);
    if (match && match[1]) return match[1];
  } catch {
    console.error(`Error reading ${filePath}`);
  }
  return fallback;
}

const proAudits = getConstant(PLAN_CATALOG_PATH, /PRO_MONTHLY_AUDIT_CAP\s*=\s*(\d+);/, "30");
const freeAudits = getConstant(PLAN_CATALOG_PATH, /FREE_AUDIT_LIMIT\s*=\s*(\d+);/, "2");
const proChats = getConstant(PLAN_CATALOG_PATH, /PRO_DAILY_CHAT_CAP\s*=\s*(\d+);/, "20");
const freeChats = getConstant(PLAN_CATALOG_PATH, /FREE_CHAT_LIMIT\s*=\s*(\d+);/, "5");
const freePlaid = getConstant(PLAN_CATALOG_PATH, /INSTITUTION_LIMITS\s*=\s*\{\s*free:\s*(\d+),/, "1");
const proPlaid = getConstant(
  PLAN_CATALOG_PATH,
  /INSTITUTION_LIMITS\s*=\s*\{\s*free:\s*\d+,\s*pro:\s*(\d+),/,
  "8"
);

const FACT_PAGE_SOURCES = new Set(["index.html", "compare.html", "faq.html", "guide.html"]);

function syncProductFacts(content) {
  let synced = content;

  synced = synced.replace(
    /<span>\d+ free audits every week<\/span>/g,
    `<span>${freeAudits} free audits every week</span>`
  );
  synced = synced.replace(
    /<span>\d+ free AskAI chats per day<\/span>/g,
    `<span>${freeChats} free AskAI chats per day</span>`
  );
  synced = synced.replace(/<li>\d+ weekly audits<\/li>/g, `<li>${freeAudits} weekly audits</li>`);
  synced = synced.replace(/<li>\d+ audits per week<\/li>/g, `<li>${freeAudits} audits per week</li>`);
  synced = synced.replace(
    /<li>\d+ AskAI chats per day<\/li>/g,
    `<li>${freeChats} AskAI chats per day</li>`
  );
  synced = synced.replace(
    /<li>\d+ Bank Snapshots? \(Manual Plaid sync\)<\/li>/g,
    `<li>${freePlaid} Bank Snapshot${Number(freePlaid) > 1 ? "s" : ""} (Manual Plaid sync)</li>`
  );
  synced = synced.replace(
    /<li>\d+ Plaid institution or fully manual use<\/li>/g,
    `<li>${freePlaid} Plaid institution or fully manual use</li>`
  );
  synced = synced.replace(
    /<li>\d+ audits\/month \(1\/day\) &amp; \d+ AskAI chats\/day<\/li>/g,
    `<li>${proAudits} audits/month &amp; ${proChats} AskAI chats/day</li>`
  );
  synced = synced.replace(
    /<li>\d+ audits\/month & \d+ AskAI chats\/day<\/li>/g,
    `<li>${proAudits} audits/month & ${proChats} AskAI chats/day</li>`
  );
  synced = synced.replace(
    /<li>\d+ audits per month and \d+ AskAI chats per day<\/li>/g,
    `<li>${proAudits} audits per month and ${proChats} AskAI chats per day</li>`
  );
  synced = synced.replace(
    /<li>\d+ audits per month<\/li>(\s*)<li>\d+ Ask AI chats per day<\/li>/g,
    `<li>${proAudits} audits per month</li>$1<li>${proChats} Ask AI chats per day</li>`
  );
  synced = synced.replace(
    /depth: \d+ audits per month, \d+ AskAI chats per day/g,
    `depth: ${proAudits} audits per month, ${proChats} AskAI chats per day`
  );
  synced = synced.replace(
    /depth: \d+ audits per month, \d+ Ask AI chats per day/g,
    `depth: ${proAudits} audits per month, ${proChats} Ask AI chats per day`
  );
  synced = synced.replace(/up to \d+ Plaid institutions/g, `up to ${proPlaid} Plaid institutions`);
  synced = synced.replace(/Up to \d+ Plaid institutions/g, `Up to ${proPlaid} Plaid institutions`);
  synced = synced.replace(/keep all \d+ usable/g, `keep all ${proPlaid} usable`);
  synced = synced.replace(/>\d+ Plaid institutions</g, `>${proPlaid} Plaid institutions<`);
  synced = synced.replace(/>\d+ institutions</g, `>${proPlaid} institutions<`);
  synced = synced.replace(
    /<li>Up to \d+ Plaid institutions with quiet balance \+ ledger upkeep<\/li>/g,
    `<li>Up to ${proPlaid} Plaid institutions with quiet balance + ledger upkeep</li>`
  );
  synced = synced.replace(/All features\. \d+ AI Chats\/day\./g, `All features. ${proChats} AI Chats/day.`);
  synced = synced.replace(
    /reasoning models, and \d+ AskAI chats per day\./g,
    `reasoning models, and ${proChats} AskAI chats per day.`
  );
  synced = synced.replace(
    /Free supports \d+ Plaid institutions?\./g,
    `Free supports ${freePlaid} Plaid institution${Number(freePlaid) === 1 ? "" : "s"}.`
  );
  synced = synced.replace(
    /Pro supports up to \d+ Plaid institutions?\./g,
    `Pro supports up to ${proPlaid} Plaid institutions.`
  );
  synced = synced.replace(
    /Pro expands usage and depth: \d+ audits per month, \d+ AskAI chats per day, up to \d+ Plaid institutions/g,
    `Pro expands usage and depth: ${proAudits} audits per month, ${proChats} AskAI chats per day, up to ${proPlaid} Plaid institutions`
  );

  return synced;
}

function repoRelative(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join("/");
}

function readTextIfPresent(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
}

function addTextChange(changes, filePath, content, reason) {
  if (readTextIfPresent(filePath) === content) return;
  changes.push({ filePath, relativePath: repoRelative(filePath), content, reason });
}

function buildChanges() {
  const changes = [];

  for (const page of SITE_PAGES) {
    const sourcePath = path.join(SITE_ROOT, page.source);
    if (!fs.existsSync(sourcePath)) throw new Error(`Missing site source: ${page.source}`);

    let generated = fs.readFileSync(sourcePath, "utf8");
    if (FACT_PAGE_SOURCES.has(page.source)) generated = syncProductFacts(generated);
    generated = applyAssetVersion(generated);
    if (page.shell) generated = applySiteShell(generated, page.shell);
    assertGeneratedShell(generated, page);

    addTextChange(changes, sourcePath, generated, "generated source");

    if (page.destination) {
      const destinationPath = path.join(SITE_ROOT, page.destination);
      addTextChange(changes, destinationPath, generated, `clean URL mirror of ${page.source}`);
    }
  }

  for (const fileName of ["catalog.json", "merchants.json"]) {
    const sourcePath = path.join(PUBLIC_DATA_ROOT, fileName);
    if (!fs.existsSync(sourcePath)) continue;
    const destinationPath = path.join(SITE_DATA_ROOT, fileName);
    addTextChange(
      changes,
      destinationPath,
      fs.readFileSync(sourcePath, "utf8"),
      `OTA data mirror of public/data/${fileName}`
    );
  }

  return changes;
}

function printLimits() {
  console.log("=== Found Limits ===");
  console.log(`Pro Audits: ${proAudits}/mo`);
  console.log(`Free Audits: ${freeAudits}/wk`);
  console.log(`Pro Chats: ${proChats}/day`);
  console.log(`Free Chats: ${freeChats}/day`);
  console.log(`Free Plaid: ${freePlaid} banks`);
  console.log(`Pro Plaid: ${proPlaid} banks`);
}

function writeChanges(changes) {
  for (const change of changes) {
    fs.mkdirSync(path.dirname(change.filePath), { recursive: true });
    fs.writeFileSync(change.filePath, change.content);
    console.log(`Synced ${change.relativePath} (${change.reason})`);
  }
}

function runCli() {
  const changes = buildChanges();
  const listProposed = process.argv.includes("--list-proposed");
  const printProposedArg = process.argv.find((arg) => arg.startsWith("--print-proposed="));
  const checkOnly = process.argv.includes("--check");

  if (listProposed) {
    process.stdout.write(JSON.stringify(changes.map((change) => change.relativePath)));
    return;
  }

  if (printProposedArg) {
    const requestedPath = printProposedArg.slice("--print-proposed=".length);
    const change = changes.find((entry) => entry.relativePath === requestedPath);
    if (!change) throw new Error(`No proposed change for ${requestedPath}`);
    process.stdout.write(change.content);
    return;
  }

  printLimits();

  if (checkOnly) {
    if (!changes.length) {
      console.log("Site sync is current.");
      return;
    }
    console.error("Site sync is not current:");
    for (const change of changes) console.error(`- ${change.relativePath}`);
    process.exitCode = 1;
    return;
  }

  writeChanges(changes);
  console.log(changes.length ? `Marketing site sync wrote ${changes.length} file(s).` : "Marketing site sync was already current.");
}

if (require.main === module) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

module.exports = {
  buildChanges,
  syncProductFacts,
};
