import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acquisitionState, installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { groupCancellationLinks } from "./catalog-cancellation-link-audit.mjs";
import { acquireRewardsSourceGroup } from "./source-group-evidence.mjs";

export const RELEASE_HEAD = "df8791c09b88123aed763305110449039fd955ed";
export const RELEASE_LEDGER_HASH = "8fd670c3c48942df661a335e320d549868c5e04222d1139739ab42a3c60d56c2";
export const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const qa = path.dirname(APPROVED_ACQUISITION_LEDGER);
const directory = path.join(qa, "release-evidence-package");
const manifestPath = path.join(directory, "manifest.json");
const inputPaths = [
  "public/data/catalog.json", "site/data/catalog.json", "catalog/surface-contract.json",
  "catalog/evidence/rewards-evidence-observations.json",
  "catalog/evidence/cancellation-link-observations.json",
  "scripts/source-group-release-package.mjs", "scripts/source-group-evidence.mjs",
  "scripts/catalog-rewards-evidence-audit.mjs", "scripts/catalog-rewards-evidence-security.mjs",
  "scripts/catalog-cancellation-link-audit.mjs", "scripts/acquisition-grant-ledger.mjs",
  "scripts/acquisition-approved-extension.mjs", "package-lock.json",
  path.join(qa,"source-coverage-batch.mjs"), path.join(qa,"source-coverage-batch-manifest.json"),
  path.join(qa,"retained-evidence-classification.json"),
];
const read = (name) => JSON.parse(fs.readFileSync(name, "utf8"));
const pins = () => Object.fromEntries(inputPaths.map((name) => [name, digest(fs.readFileSync(path.resolve(root, name)))]));

export function selectReleaseGroups(catalog, cancellationArtifact, contract, referenceDate) {
  const names = Object.keys(catalog.REWARDS_EVIDENCE.rows).sort();
  if (names.length !== 16) throw new Error("release rewards census drifted");
  const all = buildRewardsEvidenceTargets(catalog);
  const targets = names.map((name) => {
    const matches = all.filter((target) => target.cardName === name);
    if (matches.length !== 1 || matches[0].urlPolicyStatus !== "ALLOWED") throw new Error("release reward identity or authority drifted");
    return matches[0];
  });
  const grouped = new Map();
  for (const target of targets) {
    const key = JSON.stringify([target.sourceUrl, target.allowedHosts]);
    if (!grouped.has(key)) grouped.set(key, { sourceUrl: target.sourceUrl, targets: [], maximumStarts: 5 });
    grouped.get(key).targets.push(target);
  }
  const sla = contract.surfaces.find((surface) => surface.id === "CANCELLATION_LINKS")?.freshness?.tightDays;
  if (!Number.isFinite(sla) || sla <= 0) throw new Error("cancellation SLA missing");
  const cancellations = groupCancellationLinks(catalog.CANCELLATION_LINKS).filter((group) => {
    const observations = cancellationArtifact.observations.filter((o) => o.url === group.url);
    if (observations.length !== 1) throw new Error("cancellation observation membership drifted");
    const observation = observations[0];
    if (JSON.stringify(observation.aliases) !== JSON.stringify(group.aliases)) throw new Error("cancellation aliases drifted");
    return new Date(referenceDate) - new Date(observation.observedAt) > sla * 86400000
      || !["REACHABLE", "ACCESS_RESTRICTED"].includes(observation.reachability);
  });
  if (cancellations.length !== 12) throw new Error("cancellation debt census drifted");
  return { rewards: [...grouped.values()], cancellations };
}

export function verifyManifest(manifest, currentPins, head, ledgerBytes, state) {
  if (manifest.kind !== "REQUALIFIED_RELEASE_SOURCE_GROUPS" || manifest.sourceHead !== RELEASE_HEAD || head !== RELEASE_HEAD) throw new Error("stale manifest HEAD");
  const { manifestHash, ...body } = manifest;
  if (digest(JSON.stringify(body)) !== manifestHash) throw new Error("manifest digest mismatch");
  if (JSON.stringify(manifest.inputs) !== JSON.stringify(currentPins)) throw new Error("manifest input drift");
  const lines = ledgerBytes.toString("utf8").split("\n");
  if (lines.at(-1) !== "" || digest(lines.slice(0,397).join("\n")+"\n") !== RELEASE_LEDGER_HASH) throw new Error("ledger prefix drift");
  if (!state.accountingKnown || state.malformedLines || state.starts !== lines.length-1 || state.starts < 397 || state.starts > 600 || state.reportedBrowserSeconds !== 0) throw new Error("ledger accounting drift");
  if (manifest.accounting.baselineStarts !== 397 || manifest.accounting.ceiling !== 600 || manifest.accounting.baselineHash !== RELEASE_LEDGER_HASH) throw new Error("manifest accounting drift");
}

function saveExclusive(name, value) {
  const fd = fs.openSync(name, "wx", 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value,null,2)+"\n"); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}

export async function runReleasePackage(args = process.argv.slice(2)) {
  const head = execFileSync("git", ["rev-parse","HEAD"], {cwd:root,encoding:"utf8"}).trim();
  const ledgerBytes = fs.readFileSync(APPROVED_ACQUISITION_LEDGER);
  const state = acquisitionState(APPROVED_ACQUISITION_LEDGER);
  const currentPins = pins();
  if (args.includes("--prepare")) {
    if (state.starts !== 397 || digest(ledgerBytes) !== RELEASE_LEDGER_HASH || head !== RELEASE_HEAD) throw new Error("requalification baseline drift");
    const referenceDate = new Date().toISOString();
    const catalog = read(path.join(root,"public/data/catalog.json"));
    const selection = selectReleaseGroups(catalog, read(path.join(root,inputPaths[4])), read(path.join(root,inputPaths[2])), referenceDate);
    const historicalPath = path.join(qa,"source-coverage-batch-manifest.json");
    const historical = read(historicalPath);
    const classificationPath = path.join(qa,"retained-evidence-classification.json");
    const classification = read(classificationPath);
    const cancellationDecisions = selection.cancellations.map((group) => {
      const retained = classification.cancellations.find((item) => item.url === group.url);
      return { ...group, disposition:"RETAINED_DEBT_REVIEW", maximumStarts:0,
        retainedDecision: retained || null,
        reason: retained?.reason || "RETAINED_HEALTH_BLOCKER_REQUIRES_SUPPORTED_DESTINATION",
      };
    });
    const manifest = {
      kind:"REQUALIFIED_RELEASE_SOURCE_GROUPS", schemaVersion:1, sourceHead:head, referenceDate,
      inputs:currentPins, historicalManifestHash:digest(fs.readFileSync(historicalPath)),
      retainedClassificationHash:digest(fs.readFileSync(classificationPath)),
      historicalSelection:historical.groups,
      supersessions:[
        {predecessor:"bonus:chase-sapphire-preferred-100000-5000-90",target:"bonus:chase-sapphire-preferred-75000-5000-90"},
        {predecessor:"bonus:chase-world-of-hyatt-business-60000-5000-90",target:"bonus:chase-world-of-hyatt-business-70000-7000-90"},
      ],
      selection:{rewards:selection.rewards,cancellations:cancellationDecisions},
      accounting:{baselineStarts:397,baselineHash:RELEASE_LEDGER_HASH,ceiling:600,
        maximumStarts:selection.rewards.length*5,remainingAfterBound:203-selection.rewards.length*5,
        fullFreshCancellationAndRewardsBound:selection.rewards.length*5+selection.cancellations.length*17},
      rationale:"All 16 release-required rewards; historical bonus acquisitions are preserved, not repeated. Twelve cancellation debts retain current failed/incomplete captures for offline review; no same-source reacquisition without new evidence. Rewards transport permits four redirects, no retries (five starts per source). Cancellation full bound is HEAD/GET each six starts plus five destination starts. Existing accounted transport and policies are unchanged.",
    };
    if(manifest.accounting.maximumStarts>203) throw new Error("selection exceeds remaining grant");
    manifest.manifestHash=digest(JSON.stringify(manifest));
    verifyManifest(manifest,currentPins,head,ledgerBytes,state);
    fs.mkdirSync(directory,{recursive:true});
    if(fs.existsSync(manifestPath)) {
      const existing=read(manifestPath);
      verifyManifest(existing,currentPins,head,ledgerBytes,state);
      console.log(JSON.stringify({manifestPath,manifestHash:existing.manifestHash,state:"ALREADY_PREPARED"}));
    } else {
      saveExclusive(manifestPath,manifest);
      console.log(JSON.stringify({manifestPath,manifestHash:manifest.manifestHash,accounting:manifest.accounting}));
    }
    return;
  }
  const manifest=read(manifestPath);
  verifyManifest(manifest,currentPins,head,ledgerBytes,state);
  const rebuilt=selectReleaseGroups(read(path.join(root,inputPaths[0])), read(path.join(root,inputPaths[4])), read(path.join(root,inputPaths[2])), manifest.referenceDate);
  if(JSON.stringify(rebuilt.rewards)!==JSON.stringify(manifest.selection.rewards)
    || JSON.stringify(rebuilt.cancellations)!==JSON.stringify(manifest.selection.cancellations.map(({url,aliases})=>({url,aliases})))) throw new Error("manifest selection drift");
  const age=Date.now()-Date.parse(manifest.referenceDate);
  if(!Number.isFinite(age)||age<0||age>86400000) throw new Error("manifest preparation expired");
  if(args.includes("--check")) {
    console.log(JSON.stringify({manifestHash:manifest.manifestHash,state:"BOUND",accounting:state}));
    return;
  }
  const argument=args.find((a)=>a.startsWith("--index="));
  if(!argument) throw new Error("select --prepare, --check or --index=N");
  const index=Number(argument.slice(8));
  if(!Number.isInteger(index)||index<0||index>=manifest.selection.rewards.length) throw new Error("invalid source group index");
  const group=manifest.selection.rewards[index];
  const output=path.join(directory,`capture-${index}.json`);
  const attempt=path.join(directory,`attempt-${index}.json`);
  if(fs.existsSync(output)) {
    const retained=read(output);
    if(retained.manifestHash!==manifest.manifestHash || retained.sourceUrl!==group.sourceUrl) throw new Error("capture binding drift");
    console.log(JSON.stringify({index,state:"ALREADY_RETAINED",output})); return;
  }
  // An interrupted attempt is never silently repeated: its consumption remains durable.
  saveExclusive(attempt,{manifestHash:manifest.manifestHash,index,before:state,startedAt:new Date().toISOString()});
  const accounting=installAcquisitionAccounting({ledgerPath:APPROVED_ACQUISITION_LEDGER,campaign:"approved-release-evidence-20260911"});
  let acquired;
  try { acquired=await acquireRewardsSourceGroup(group.targets,{accounting,timeoutMs:8000}); }
  finally { accounting.restore(); }
  const after=acquisitionState(APPROVED_ACQUISITION_LEDGER);
  if(after.starts-state.starts>group.maximumStarts) throw new Error("source group bound exceeded");
  saveExclusive(output,{manifestHash:manifest.manifestHash,index,...acquired,before:state,after});
  console.log(JSON.stringify({index,starts:after.starts-state.starts,remaining:after.remainingStarts,outcomes:acquired.observations.map(o=>({cardName:o.cardName,status:o.semanticStatus,fetch:o.fetchStatus,reason:o.semanticReason}))}));
}
