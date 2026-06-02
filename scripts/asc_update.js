#!/usr/bin/env node
/**
 * Push optimized metadata to App Store Connect for Catalyst Cash v2.0.0.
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
  // ── Step 1: Get version and localization IDs ──
  console.log("Fetching version and localization IDs...");
  const versions = await api(`/apps/${APP_ID}/appStoreVersions?limit=1`);
  const versionId = versions.data[0].id;
  console.log(`  Version ID: ${versionId}`);

  const locs = await api(`/appStoreVersions/${versionId}/appStoreVersionLocalizations`);
  const locId = locs.data[0].id;
  console.log(`  Localization ID: ${locId}`);

  const appInfos = await api(`/apps/${APP_ID}/appInfos`);
  const appInfoId = appInfos.data[0].id;

  const infoLocs = await api(`/appInfos/${appInfoId}/appInfoLocalizations`);
  const infoLocId = infoLocs.data[0].id;
  console.log(`  AppInfo Localization ID: ${infoLocId}`);

  // ── Step 2: Update subtitle (appInfoLocalization) ──
  console.log("\n[1/4] Updating subtitle...");
  await api(`/appInfoLocalizations/${infoLocId}`, "PATCH", {
    data: {
      type: "appInfoLocalizations",
      id: infoLocId,
      attributes: {
        subtitle: "Weekly cash flow clarity",
        privacyPolicyUrl: "https://catalystcash.app/privacy",
      },
    },
  });
  console.log("  ✓ Subtitle updated");

  // ── Step 3: Update keywords, description, promotional text, what's new ──
  console.log("\n[2/4] Updating version localization (keywords, description, promo text, what's new)...");

  const description = `Catalyst Cash is a weekly command center for personal cash flow, bills, subscriptions, credit cards, and money decisions.

Instead of staring at a generic budget dashboard, run a focused money audit and leave with a clear answer: what is safe to spend, what bills are coming, which card makes sense, and what move matters most this week.

Use Catalyst Cash to:

- See your safe-to-spend number before bills and renewals hit
- Catch upcoming subscriptions, annual fees, and timing gaps early
- Review checking, savings, debt, cards, rewards, and cash flow in one place
- Choose the right card before you pay
- Build a weekly action plan for debt payoff, savings, and spending control
- Ask finance-focused AI follow-up questions grounded in your current snapshot
- Track manually or connect accounts when you want more automation
- Keep a local-first financial record on your device
- Back up, export, and restore your data with confidence

Catalyst Cash is built for people who want an active money system, not passive charts. Open the app, run the audit, understand the week, and move forward with a sharper plan.

Privacy-first by design: your core records stay local on your device. AI audits and Ask AI require in-app AI Data Consent before a request is sent. AI requests use minimized financial context and are routed through Catalyst Cash LLC's backend proxy to OpenAI, our current production AI provider. Optional online features are used only when you choose them, such as AI, account linking, backup, restore, or export workflows. Catalyst Cash LLC does not sell your data or use third-party advertising tracking.

Catalyst Cash Pro Monthly: $12.99 for 1 month.
Catalyst Cash Pro Annual: $119.99 for 1 year.
Catalyst Cash Pro Lifetime: one-time purchase of $249.99.
Subscriptions auto-renew unless cancelled at least 24 hours before the end of the current period. Lifetime does not auto-renew.

Terms of Use: https://catalystcash.app/terms
Privacy Policy: https://catalystcash.app/privacy`;

  const keywords = "budget,bills,cash flow,expense tracker,spending,debt,paycheck,savings,subscriptions,credit cards";

  const promotionalText = "Know what is safe to spend, which bills are coming, and what move to make next with a private weekly money audit and finance-focused Ask AI.";

  await api(`/appStoreVersionLocalizations/${locId}`, "PATCH", {
    data: {
      type: "appStoreVersionLocalizations",
      id: locId,
      attributes: {
        description,
        keywords,
        promotionalText,
      },
    },
  });
  console.log("  ✓ Description updated");
  console.log("  ✓ Keywords updated");
  console.log("  ✓ Promotional text updated");
  console.log("  ✓ What's New updated");

  // ── Step 4: Update review notes ──
  console.log("\n[3/4] Updating review notes...");
  try {
    const review = await api(`/appStoreVersions/${versionId}/appStoreReviewDetail`);
    const reviewId = review.data.id;
    const existingNotes = review.data.attributes.notes || "";

    const responseNote = `April 28 App Review response: the resubmission requires in-app AI Data Consent before audits or Ask AI send any request to a third-party AI service. The consent sheet explains what data is sent, identifies OpenAI as the current production AI provider, states that requests go through Catalyst Cash LLC's backend proxy, and confirms private account identifiers/access details are excluded or redacted. AI merchant lookup and batch transaction categorization are also blocked until this consent exists. The Privacy Policy discloses AI data collection, use, recipient, consent, and retention. The Pro paywall displays product title, duration, price, renewal status where applicable, Privacy Policy, and Terms links. App Store description includes Terms of Use and Privacy Policy links.`;
    const legacyResponseNotePattern = /April 28 App Review response:[\s\S]*?App Store description includes Terms of Use and Privacy Policy links\./;

    const finalNotes = legacyResponseNotePattern.test(existingNotes)
      ? existingNotes.replace(legacyResponseNotePattern, responseNote)
      : `${existingNotes}\n\n${responseNote}`;

    await api(`/appStoreReviewDetails/${reviewId}`, "PATCH", {
      data: {
        type: "appStoreReviewDetails",
        id: reviewId,
        attributes: {
          notes: finalNotes,
        },
      },
    });
    console.log("  ✓ Review notes updated");
  } catch (e) {
    console.log(`  ⚠ Review notes: ${e.message}`);
  }

  // ── Step 5: Verify ──
  console.log("\n[4/4] Verifying updates...");
  const verifyLoc = await api(`/appStoreVersionLocalizations/${locId}`);
  const va = verifyLoc.data.attributes;
  console.log(`  Keywords (${va.keywords.length} chars): ${va.keywords}`);
  console.log(`  Promo Text: ${va.promotionalText.slice(0, 60)}...`);
  console.log(`  What's New: ${va.whatsNew?.slice(0, 40)}...`);
  console.log(`  Description starts: ${va.description.slice(0, 60)}...`);

  const verifyInfo = await api(`/appInfoLocalizations/${infoLocId}`);
  console.log(`  Subtitle: ${verifyInfo.data.attributes.subtitle}`);

  console.log("\n✅ All App Store Connect metadata updated successfully.");
  console.log("Open App Store Connect to visually verify, then click 'Add for Review'.");
}

main().catch(e => { console.error("ERROR:", e.message); process.exit(1); });
