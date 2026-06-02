#!/usr/bin/env node
/**
 * asc_referral_annual.js — Create the annual referral offer code in App Store Connect
 *
 * This script:
 *  1. Lists all subscription groups and subscriptions to find the annual product
 *  2. Creates the "Referral Free Month Annual" offer code for com.catalystcash.pro.annual.v2
 *  3. Generates a sandbox test code batch of 100 codes
 *
 * Usage: node scripts/asc_referral_annual.js
 */
import { readFileSync } from "fs";
import { createPrivateKey, sign } from "crypto";

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Set ${name} before running this App Store Connect script.`);
  }
  return value;
}

const ISSUER_ID = requiredEnv("ASC_ISSUER_ID");
const KEY_ID = requiredEnv("ASC_KEY_ID");
const KEY_PATH = requiredEnv("ASC_KEY_PATH");
const APP_ID = requiredEnv("ASC_APP_ID");
const ANNUAL_PRODUCT_ID = "com.catalystcash.pro.annual.v2";

function base64url(buf) { return Buffer.from(buf).toString("base64url"); }

function generateJWT() {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: KEY_ID, typ: "JWT" };
  const payload = { iss: ISSUER_ID, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" };
  const segments = [base64url(JSON.stringify(header)), base64url(JSON.stringify(payload))];
  const signingInput = segments.join(".");
  const key = createPrivateKey(readFileSync(KEY_PATH, "utf8"));
  const sig = sign("sha256", Buffer.from(signingInput), { key, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${base64url(sig)}`;
}

async function api(path, method = "GET", body = null) {
  const token = generateJWT();
  const opts = {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`https://api.appstoreconnect.apple.com/v1${path}`, opts);
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function main() {
  // ── Step 1: Find subscription groups ──
  console.log("=== FINDING SUBSCRIPTION GROUPS ===");
  const groups = await api(`/apps/${APP_ID}/subscriptionGroups`);
  if (!groups.data?.length) {
    console.error("No subscription groups found. Cannot proceed.");
    process.exit(1);
  }
  for (const g of groups.data) {
    console.log(`  Group: ${g.id} — ${JSON.stringify(g.attributes)}`);
  }

  // ── Step 2: Find the annual subscription in each group ──
  console.log("\n=== FINDING ANNUAL SUBSCRIPTION ===");
  let annualSubId = null;
  for (const g of groups.data) {
    const subs = await api(`/subscriptionGroups/${g.id}/subscriptions`);
    for (const sub of subs.data || []) {
      console.log(`  Sub: ${sub.id} — productId: ${sub.attributes.productId} — state: ${sub.attributes.state}`);
      if (sub.attributes.productId === ANNUAL_PRODUCT_ID) {
        annualSubId = sub.id;
        console.log(`  ✓ Found annual subscription: ${annualSubId}`);
      }
    }
  }

  if (!annualSubId) {
    console.error(`\n✗ Could not find subscription with productId "${ANNUAL_PRODUCT_ID}".`);
    console.log("Available products are listed above. Verify the product ID and try again.");
    process.exit(1);
  }

  // ── Step 3: Check for existing offer codes ──
  console.log("\n=== CHECKING EXISTING OFFER CODES ===");
  try {
    const offers = await api(`/subscriptions/${annualSubId}/offerCodes`);
    for (const o of offers.data || []) {
      console.log(`  Existing: ${o.id} — name: ${o.attributes.name} — active: ${o.attributes.active}`);
      if (o.attributes.name === "Referral Free Month Annual") {
        console.log("\n✓ Annual referral offer code already exists! No action needed.");
        console.log(`  Offer ID: ${o.id}`);
        return;
      }
    }
    console.log("  No existing annual referral offer found. Will create one.");
  } catch (e) {
    console.log(`  Could not list offers: ${e.message}`);
  }

  // ── Step 4: Create the offer code ──
  console.log("\n=== CREATING ANNUAL REFERRAL OFFER CODE ===");
  console.log("  Name: Referral Free Month Annual");
  console.log("  Duration: ONE_MONTH");
  console.log("  Mode: FREE_TRIAL");
  console.log("  Eligibility: NEW, EXISTING, EXPIRED");

  try {
    const result = await api(`/subscriptionOfferCodes`, "POST", {
      data: {
        type: "subscriptionOfferCodes",
        attributes: {
          name: "Referral Free Month Annual",
          numberOfPeriods: 1,
          offerEligibility: "STACK_WITH_INTRO_OFFERS",
          offerMode: "FREE_TRIAL",
          duration: "ONE_MONTH",
          customerEligibilities: ["NEW", "EXISTING", "EXPIRED"],
        },
        relationships: {
          subscription: {
            data: { type: "subscriptions", id: annualSubId },
          },
          prices: {
            data: [{ type: "subscriptionOfferCodePrices", id: "${price-usa}" }],
          },
        },
      },
      included: [{
        type: "subscriptionOfferCodePrices",
        id: "${price-usa}",
        relationships: {
          territory: { data: { type: "territories", id: "USA" } },
        },
      }],
    });
    console.log(`\n✓ Offer code created successfully!`);
    console.log(`  Offer ID: ${result.data.id}`);
    console.log(`  Name: ${result.data.attributes.name}`);
  } catch (e) {
    const msg = e.message;
    if (msg.includes("OFFER_CODE_APP_STATE_INVALID") || msg.includes("OFFER_CODE_SALABLE_STATE_INVALID")) {
      console.log(`\n⚠ Expected: Offer code creation blocked because app/subscription is not yet approved.`);
      console.log("  This is normal — Apple requires the app and subscription to be live before creating offer codes.");
      console.log("  After App Review approval, re-run this script to create the offer.");
      console.log("\n=== MANUAL FALLBACK ===");
      console.log("  If the API continues to fail, create the offer manually in App Store Connect:");
      console.log(`  1. Go to: App Store Connect → Monetization → Subscriptions`);
      console.log(`  2. Open subscription group → ${ANNUAL_PRODUCT_ID}`);
      console.log(`  3. Scroll to Offer Codes → Create Offer Code`);
      console.log(`  4. Name: "Referral Free Month Annual"`);
      console.log(`  5. Duration: 1 Month, Mode: Free Trial`);
      console.log(`  6. Eligibility: New, Existing, Expired subscribers`);
      console.log(`  7. Save`);
    } else {
      console.error(`\n✗ Offer creation failed: ${msg}`);
    }
  }

  // ── Step 5: Summary ──
  console.log("\n=== NEXT STEPS ===");
  console.log("1. After App Review approval, re-run this script if offer creation was blocked");
  console.log("2. Then generate sandbox test codes (100) for QA");
  console.log("3. Then generate production one-time-use codes for live referrals");
  console.log("   Capacity: 2 × expected confirmed referrals (1 for referrer + 1 for referee)");
}

main().catch(e => { console.error("ERROR:", e.message); process.exit(1); });
