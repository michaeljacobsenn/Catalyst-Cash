import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadPilotContext,
  pilotClock,
  runIsolatedPilot,
} from "./pilot-evidence-cycle.mjs";
import { buildCatalogRecordReceiptBridgeBundle } from "./catalog-record-receipt-bridge.mjs";
import {
  validateCatalogRecordCandidate,
  writeCatalogRecordCandidate,
} from "./catalog-record-candidate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const APPLE_CARD_PILOT = Object.freeze({
  surfaceId: "REWARDS_CATALOG",
  recordId: "rewards-card:apple-card",
});

export const APPLE_CARD_CHANGED_CATCH_ALL = 2.25;

function requireAppleCardRecord(context) {
  if (context.record.surfaceId !== APPLE_CARD_PILOT.surfaceId
    || context.record.recordId !== APPLE_CARD_PILOT.recordId
    || context.record.value.cardKey !== "Apple Card"
    || typeof context.record.value["catch-all"] !== "number") {
    throw new Error("Apple Card pilot did not resolve through the Rewards selector");
  }
  return context.record;
}

/**
 * Load the operational Apple Card through the real selector, then create one
 * changed canonical value for an isolated run. The changed value is synthetic;
 * it is not an assertion about the live Apple Card program.
 */
export async function loadAppleCardRewardsPilotContext({ root = ROOT } = {}) {
  const operationalContext = await loadPilotContext({ root, pilot: APPLE_CARD_PILOT });
  const operationalRecord = requireAppleCardRecord(operationalContext);
  const proposedValue = structuredClone(operationalRecord.value);
  proposedValue["catch-all"] = APPLE_CARD_CHANGED_CATCH_ALL;
  if (proposedValue["catch-all"] === operationalRecord.value["catch-all"]) {
    throw new Error("Apple Card pilot proposed value must differ from the operational value");
  }
  const context = await loadPilotContext({
    root,
    pilot: APPLE_CARD_PILOT,
    proposedValue,
  });
  requireAppleCardRecord(context);
  if (context.operationalRecord.value["catch-all"] !== operationalRecord.value["catch-all"]
    || context.record.value["catch-all"] !== APPLE_CARD_CHANGED_CATCH_ALL) {
    throw new Error("Apple Card pilot selector and proposed-value closure drifted");
  }
  return context;
}

/**
 * Execute the same isolated packet path used by the FDIC pilot, but for the
 * changed Apple Card record. The bridge is rebuilt from the exact packet so a
 * candidate validator receives a branded capability, never caller-supplied
 * receipt rows or success flags.
 */
export async function runAppleCardRewardsPilot({ root = ROOT, ...options } = {}) {
  const context = await loadAppleCardRewardsPilotContext({ root });
  let built;
  const result = await runIsolatedPilot(context, {
    ...options,
    onBuilt(packet) {
      built = packet;
      options.onBuilt?.(packet);
    },
  });
  const bridge = result.bridgeError || !built
    ? null
    : buildCatalogRecordReceiptBridgeBundle(built.packet);
  return { context, result, built, bridge };
}

export async function qualifyAppleCardRewardsCandidate({
  root = ROOT,
  directory,
  ...options
} = {}) {
  const run = await runAppleCardRewardsPilot({ root, ...options });
  if (!run.bridge || run.result.applied.verified !== 1
    || run.result.pilotRow?.state !== "VERIFIED") {
    throw new Error("Apple Card pilot did not produce one verified changed record");
  }
  const validation = await validateCatalogRecordCandidate({
    context: run.context,
    receiptBridge: run.bridge,
    asOf: options.asOf || pilotClock(run.context).asOf,
    expectedSurfaceId: APPLE_CARD_PILOT.surfaceId,
    expectedRecordId: APPLE_CARD_PILOT.recordId,
  });
  const written = directory === undefined
    ? null
    : writeCatalogRecordCandidate({ directory, validation });
  return { ...run, validation, written };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 2 || (args.length > 0 && args[0] !== "--candidate")) {
    throw new Error("Usage: apple-card-rewards-pilot.mjs [--candidate DIRECTORY]");
  }
  const directory = args.length === 2 ? args[1] : undefined;
  const result = await qualifyAppleCardRewardsCandidate({ directory });
  process.stdout.write(JSON.stringify({
    credit: result.result.credit,
    pilot: result.result.pilotRow,
    validation: result.validation,
    written: result.written,
  }, null, 2) + "\n");
  process.stdout.write("\nISOLATED REWARDS REPLAY. Authoritative credit: NONE.\n");
}
