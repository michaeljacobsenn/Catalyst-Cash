import fs from "node:fs";
import { describe,it,expect } from "vitest";
import { digest } from "./source-group-release-package.mjs";
import { validateReleaseCapture, integrateReleaseObservations } from "./source-group-release-integration.mjs";
import { evaluateRewardsSemanticEvidence } from "./catalog-rewards-evidence-audit.mjs";
import { encodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";
const date="2026-09-12T02:00:00.000Z";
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
  it("derives summary counts from validation rather than retaining stale totals",()=>{
    const catalog=JSON.parse(fs.readFileSync(new URL("../public/data/catalog.json",import.meta.url)));
    const baseline=JSON.parse(fs.readFileSync(new URL("../catalog/evidence/rewards-evidence-observations.json",import.meta.url)));
    baseline.summary.verifiedPromotedCount=-1;
    const selected=baseline.observations.filter(o=>Object.hasOwn(catalog.REWARDS_EVIDENCE.rows,o.cardName));
    const {artifact,result}=integrateReleaseObservations(baseline,selected,catalog,baseline.generatedAt);
    expect(artifact.summary.verifiedPromotedCount).toBe(result.verifiedPromotedCount);
    expect(artifact.summary.promotedDebtCount).toBe(result.promotedDebtCount);
    // The selection is exactly the row set the bundled receipt mirrors; the
    // run count must follow that selection, not a retained total.
    const mirroredRows = Object.keys(catalog.REWARDS_EVIDENCE.rows);
    expect(mirroredRows.length).toBeGreaterThan(0);
    expect(selected.map((o)=>o.cardName).sort()).toEqual([...mirroredRows].sort());
    expect(artifact.summary.fetchedThisRun).toBe(mirroredRows.length);
    expect(artifact.summary.fetchedThisRun).not.toBe(baseline.summary.fetchedThisRun);
  });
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
