import fs from "node:fs";
import { describe,it,expect } from "vitest";
import { digest } from "./source-group-release-package.mjs";
import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";
import { validateReleaseCapture, integrateReleaseObservations } from "./source-group-release-integration.mjs";
import {
  buildRewardsEvidenceTargets,
  evaluateRewardsSemanticEvidence,
  getRewardsSurfaceContractHash,
  stableHash,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  encodeNormalizedEvidenceCapture,
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
} from "./catalog-rewards-evidence-security.mjs";
const date="2026-09-12T02:00:00.000Z";
const historicalEvidencePath=new URL("../catalog/evidence/rewards-evidence-observations.json",import.meta.url);
const catalogPath=new URL("../public/data/catalog.json",import.meta.url);
function fixture() {
  const target={cardName:"PayPal Cashback Mastercard",sourceUrl:"https://www.paypal.com/example",cohort:"PROMOTED_VERIFIED",sourceOrigin:"CATALOG_ROW",claimSetHash:"claim",rowFactHash:"row",sourcePolicyHash:"policy",claims:[]};
  const bytes=Buffer.from("<html><title>PayPal Cashback Mastercard</title><body><h1>PayPal Cashback Mastercard</h1><p>1.5% cash back on all purchases. This official product page explains the PayPal Cashback Mastercard rewards program. Eligible purchases earn cash back with this credit card, subject to the program terms and exclusions. Review all terms before applying for this credit card. The rewards program applies to eligible purchases only.</p></body></html>");
  const {normalizedCapture,...semantic}=evaluateRewardsSemanticEvidence(target.cardName,[],bytes,"text/html",{includeNormalizedCapture:true});
  const raw={sourceUrl:target.sourceUrl,observedAt:date,status:200,headers:{"content-type":"text/html"},complete:true,receivedBytes:bytes.length,retainedBytes:bytes.length,sha256:digest(bytes),bodyBase64:bytes.toString("base64")};
  const observation={...target,observedAt:date,fetchStatus:"OK",finalUrl:target.sourceUrl,httpStatus:200,contentType:"text/html",redirectHosts:["www.paypal.com"],evidenceCapture:encodeNormalizedEvidenceCapture(normalizedCapture),...semantic};
  const payload={manifestHash:"manifest",index:0,sourceUrl:target.sourceUrl,before:{starts:0},after:{starts:1},captures:[raw],observations:[observation]};
  const ledger=[{campaign:"approved-release-evidence-20260911",transport:"https.request",host:"www.paypal.com",at:date}];
  const group={sourceUrl:target.sourceUrl,targets:[target]};
  return {payload,group,ledger};
}
const check=({payload,group,ledger})=>validateReleaseCapture(payload,group,0,"manifest",ledger);
describe("release integration response binding",()=>{
  it("derives summary counts from validation for an isolated current roster",()=>{
    const fullCatalog=JSON.parse(fs.readFileSync(catalogPath));
    const cardName="PayPal Cashback Mastercard";
    const catalog={
      REWARDS_CATALOG:{[cardName]:fullCatalog.REWARDS_CATALOG[cardName]},
      PUBLIC_WELCOME_BONUSES:[],
      REWARDS_EVIDENCE:{rows:{[cardName]:fullCatalog.REWARDS_EVIDENCE.rows[cardName]}},
    };
    const [target]=buildRewardsEvidenceTargets(catalog);
    const claimText=target.claims.map((claim)=>`${claim.anchorGroups[0][0]} ${claim.valueTokens[0]}`).join(". " );
    const body=`<html><head><title>${target.cardName}</title></head><body><main><h1>${target.cardName}</h1><p>${target.cardName}. ${claimText}.</p><p>Review the official rewards program terms, eligibility rules, exclusions, purchase definitions, and account disclosures before applying. Rewards are subject to the issuer agreement and the account must remain open and in good standing.</p></main></body></html>`;
    const {normalizedCapture,...semantic}=evaluateRewardsSemanticEvidence(target.cardName,target.claims,body,"text/html",{includeNormalizedCapture:true});
    const observation={
      cardName:target.cardName,cohort:target.cohort,sourceOrigin:target.sourceOrigin,
      sourceUrl:target.sourceUrl,claimSetHash:target.claimSetHash,rowFactHash:target.rowFactHash,
      sourcePolicyHash:target.sourcePolicyHash,algorithmVersion:REWARDS_EVIDENCE_ALGORITHM_VERSION,
      observedAt:date,fetchStatus:"OK",httpStatus:200,finalUrl:target.sourceUrl,
      finalHost:new URL(target.sourceUrl).hostname,redirectCount:0,
      redirectHosts:[new URL(target.sourceUrl).hostname],contentType:"text/html",
      contentBytes:Buffer.byteLength(body),evidenceCapture:encodeNormalizedEvidenceCapture(normalizedCapture),
      ...semantic,
    };
    const baseline={
      schemaVersion:2,algorithmVersion:REWARDS_EVIDENCE_ALGORITHM_VERSION,
      surfaceContractHash:getRewardsSurfaceContractHash(),
      sourceRegistryHash:stableHash([{cardName:target.cardName,sourcePolicyHash:target.sourcePolicyHash}]),
      rewardsCatalogHash:stableHash(catalog.REWARDS_CATALOG),
      catalogDebt:[],catalogDebtHash:stableHash([]),
      observations:[observation],observationsHash:stableHash([observation]),
      summary:{verifiedPromotedCount:-1,promotedDebtCount:-1,fetchedThisRun:999,replayedThisRun:999},
    };
    const {artifact,result}=integrateReleaseObservations(baseline,[observation],catalog,date);
    expect(result.structuralErrors).toEqual([]);
    expect(artifact.summary).toEqual({
      verifiedPromotedCount:result.verifiedPromotedCount,
      promotedDebtCount:result.promotedDebtCount,
      fetchedThisRun:1,replayedThisRun:1,
    });
    expect(artifact.summary).toMatchObject({verifiedPromotedCount:1,promotedDebtCount:0});
    expect(artifact.summary.fetchedThisRun).not.toBe(baseline.summary.fetchedThisRun);
  });
  // Full pinned historical and physical current catalog refusals measured 5.997s
  // locally and 13.441s on hosted Linux. Keep a finite execution budget so all
  // roster and canonical-byte preservation assertions complete.
  it("refuses pinned historical observations when their roster drifts and leaves canonical inputs read-only",()=>{
    const canonicalBytes=fs.readFileSync(historicalEvidencePath);
    const canonicalCatalogBytes=fs.readFileSync(catalogPath);
    const {parentBytes:bytes,catalogBytes}=historicalV5PromotionFixture();
    const baseline=JSON.parse(bytes);
    const catalog=JSON.parse(catalogBytes);
    const selected=baseline.observations.filter((observation)=>Object.hasOwn(catalog.REWARDS_EVIDENCE.rows,observation.cardName));
    const targetByName=new Map(buildRewardsEvidenceTargets(catalog).map((target)=>[target.cardName,target]));
    const stale=baseline.observations.filter((observation)=>{
      const target=targetByName.get(observation.cardName);
      return target && ["sourceUrl","claimSetHash","rowFactHash","sourcePolicyHash"].some((key)=>observation[key]!==target[key]);
    });
    expect(baseline.observations).toHaveLength(220);
    expect(selected).toHaveLength(Object.keys(catalog.REWARDS_EVIDENCE.rows).length);
    expect(stale).toHaveLength(20);
    let refusal;
    try { integrateReleaseObservations(baseline,selected,catalog,baseline.generatedAt); } catch (error) { refusal=String(error); }
    expect(refusal).toContain("observation source, row, policy, algorithm, or claim roster drift");
    for(const observation of stale) expect(refusal).toContain(observation.cardName);
    const currentCatalog=JSON.parse(canonicalCatalogBytes);
    const currentSelected=baseline.observations.filter((observation)=>Object.hasOwn(currentCatalog.REWARDS_EVIDENCE.rows,observation.cardName));
    expect(()=>integrateReleaseObservations(baseline,currentSelected,currentCatalog,baseline.generatedAt))
      .toThrow("observation source, row, policy, algorithm, or claim roster drift");
    expect(fs.readFileSync(historicalEvidencePath)).toEqual(canonicalBytes);
    expect(fs.readFileSync(catalogPath)).toEqual(canonicalCatalogBytes);
  },30_000);
  it("replays exact raw bytes while preserving observation time",()=>{const f=fixture();expect(check(f)[0]).toEqual(f.payload.observations[0]);});
  it.each(["body","product","timestamp","ledger","semantic","contract","index","invalidCaptureTime","invalidLedgerTime","invalidObservationTime","invalidRange"])("refuses %s mutation",(kind)=>{
    const f=fixture();
    if(kind==="body") f.payload.captures[0].bodyBase64=Buffer.from("forged").toString("base64");
    if(kind==="product") f.payload.observations[0].cardName="other product";
    if(kind==="timestamp") f.payload.observations[0].observedAt="2026-09-12T03:00:00.000Z";
    if(kind==="ledger") f.ledger[0].host="other.example";
    if(kind==="semantic") f.payload.observations[0].semanticStatus="FORGED";
    if(kind==="contract") f.payload.observations[0].rowFactHash="forged";
    if(kind==="index") f.payload.index=2;
    if(kind==="invalidCaptureTime") f.payload.captures[0].observedAt="invalid";
    if(kind==="invalidLedgerTime") f.ledger[0].at="invalid";
    if(kind==="invalidObservationTime") f.payload.observations[0].observedAt="invalid";
    if(kind==="invalidRange") f.payload.before.starts=0.5;
    expect(()=>check(f)).toThrow();
  });
});
