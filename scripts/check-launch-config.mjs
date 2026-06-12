import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FREE_AUDIT_LIMIT,
  FREE_CHAT_LIMIT,
  FREE_MODEL_ID,
  INSTITUTION_LIMITS,
  PRO_BOARDROOM_MODEL_ID,
  PRO_DAILY_CHAT_CAP,
  PRO_MODEL_CAPS,
  PRO_MONTHLY_AUDIT_CAP,
  PRO_PRIMARY_MODEL_ID,
  PRO_VOLUME_MODEL_ID,
} from "../src/modules/planCatalog.js";
import {
  FREE_AUDITS_PER_WEEK,
  FREE_CHATS_PER_DAY,
  FREE_MODEL_ID as WORKER_FREE_MODEL_ID,
  PRO_AUDITS_PER_MONTH,
  PRO_BOARDROOM_MODEL_ID as WORKER_PRO_BOARDROOM_MODEL_ID,
  PRO_CHATS_PER_DAY,
  PRO_MODEL_CAPS as WORKER_PRO_MODEL_CAPS,
  PRO_PRIMARY_MODEL_ID as WORKER_PRO_PRIMARY_MODEL_ID,
  PRO_VOLUME_MODEL_ID as WORKER_PRO_VOLUME_MODEL_ID,
} from "../worker/src/lib/quota.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

function readRepoFile(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function fail(message) {
  console.error(`Launch config check failed: ${message}`);
  process.exitCode = 1;
}

function expectEqual(label, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label} mismatch. Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`);
  }
}

function parseObjectLiteral(source, name) {
  const match = source.match(new RegExp(`const\\s+${name}\\s*=\\s*\\{([\\s\\S]*?)\\};`));
  if (!match) {
    fail(`Could not find ${name}.`);
    return {};
  }

  const entries = {};
  for (const entry of match[1].split(",")) {
    const parts = entry.split(":");
    if (parts.length < 2) continue;
    const key = parts[0].trim();
    const value = Number(parts.slice(1).join(":").trim().replace(/_/g, ""));
    if (key && Number.isFinite(value)) entries[key] = value;
  }
  return entries;
}

const plaidConfigSource = readRepoFile("worker/src/lib/plaidConfig.js");
const gatingSource = readRepoFile("src/modules/subscription/gating.js");
const syncSiteSource = readRepoFile("scripts/sync-site.cjs");

expectEqual("free audit limit", FREE_AUDIT_LIMIT, FREE_AUDITS_PER_WEEK);
expectEqual("pro audit limit", PRO_MONTHLY_AUDIT_CAP, PRO_AUDITS_PER_MONTH);
expectEqual("free chat limit", FREE_CHAT_LIMIT, FREE_CHATS_PER_DAY);
expectEqual("pro chat limit", PRO_DAILY_CHAT_CAP, PRO_CHATS_PER_DAY);
expectEqual("free model", FREE_MODEL_ID, WORKER_FREE_MODEL_ID);
expectEqual("pro primary model", PRO_PRIMARY_MODEL_ID, WORKER_PRO_PRIMARY_MODEL_ID);
expectEqual("pro volume model", PRO_VOLUME_MODEL_ID, WORKER_PRO_VOLUME_MODEL_ID);
expectEqual("pro boardroom model", PRO_BOARDROOM_MODEL_ID, WORKER_PRO_BOARDROOM_MODEL_ID);
expectEqual("pro model caps", PRO_MODEL_CAPS, WORKER_PRO_MODEL_CAPS);
expectEqual("Plaid institution limits", parseObjectLiteral(plaidConfigSource, "PLAID_INSTITUTION_LIMITS"), INSTITUTION_LIMITS);

if (!/const\s+BUILD_GATING_OVERRIDE\s*=\s*null;/.test(gatingSource)) {
  fail("production launch gating override must be null so live entitlement gates are enforced.");
}

if (!/const\s+freeChats\s*=\s*getConstant\([^,]+,\s*\/FREE_CHAT_LIMIT[\s\S]*?,\s*"5"\);/.test(syncSiteSource)) {
  fail("site sync fallback for free chat limit must match planCatalog.");
}

if (!process.exitCode) {
  console.log("Launch config check passed.");
}
