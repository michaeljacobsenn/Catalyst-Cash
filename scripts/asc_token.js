#!/usr/bin/env node
/**
 * Generate a JWT for App Store Connect API and fetch app metadata.
 * Usage: node asc_token.js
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

function base64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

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

async function api(path) {
  const token = generateJWT();
  const res = await fetch(`https://api.appstoreconnect.apple.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
  return res.json();
}

async function main() {
  // 1. Get app info
  console.log("=== APP INFO ===");
  const app = await api(`/apps/${APP_ID}?include=appInfos,appStoreVersions`);
  console.log(JSON.stringify(app.data?.attributes, null, 2));

  // 2. Get the latest app store version
  console.log("\n=== APP STORE VERSIONS ===");
  const versions = await api(`/apps/${APP_ID}/appStoreVersions?limit=3`);
  for (const v of versions.data || []) {
    console.log(`  ${v.attributes.versionString} — ${v.attributes.appStoreState}`);
  }

  const latestVersion = versions.data?.[0];
  if (!latestVersion) {
    console.log("No versions found.");
    return;
  }

  const versionId = latestVersion.id;
  console.log(`\nLatest version ID: ${versionId}`);

  // 3. Get localizations for the latest version
  console.log("\n=== VERSION LOCALIZATIONS ===");
  const locs = await api(`/appStoreVersions/${versionId}/appStoreVersionLocalizations`);
  for (const loc of locs.data || []) {
    const a = loc.attributes;
    console.log(`\n--- ${a.locale} ---`);
    console.log(`Description:\n${a.description}`);
    console.log(`\nKeywords: ${a.keywords}`);
    console.log(`Promotional Text: ${a.promotionalText}`);
    console.log(`What's New: ${a.whatsNew}`);
    console.log(`Support URL: ${a.supportUrl}`);
    console.log(`Marketing URL: ${a.marketingUrl}`);
  }

  // 4. Get app info localizations (name, subtitle, privacy policy URL)
  console.log("\n=== APP INFO LOCALIZATIONS ===");
  const appInfos = await api(`/apps/${APP_ID}/appInfos`);
  const latestInfo = appInfos.data?.[0];
  if (latestInfo) {
    const infoLocs = await api(`/appInfos/${latestInfo.id}/appInfoLocalizations`);
    for (const loc of infoLocs.data || []) {
      const a = loc.attributes;
      console.log(`\n--- ${a.locale} ---`);
      console.log(`Name: ${a.name}`);
      console.log(`Subtitle: ${a.subtitle}`);
      console.log(`Privacy Policy URL: ${a.privacyPolicyUrl}`);
      console.log(`Privacy Policy Text: ${a.privacyPolicyText}`);
      console.log(`Privacy Choices URL: ${a.privacyChoicesUrl}`);
    }
  }

  // 5. Get screenshot sets
  console.log("\n=== SCREENSHOT SETS ===");
  const locId = locs.data?.[0]?.id;
  if (locId) {
    const sets = await api(`/appStoreVersionLocalizations/${locId}/appScreenshotSets`);
    for (const s of sets.data || []) {
      console.log(`  ${s.attributes.screenshotDisplayType}`);
    }
  }
}

main().catch(e => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
