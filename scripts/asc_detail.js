#!/usr/bin/env node
/**
 * Fetch detailed screenshot info and review text for ASC optimization.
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
const SHOW_REVIEW_PASSWORD = process.argv.includes("--show-review-password");

function base64url(buf) { return Buffer.from(buf).toString("base64url"); }

function redactSecret(value) {
  if (!value) return "";
  return SHOW_REVIEW_PASSWORD ? value : "[redacted]";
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
  // Get versions
  const versions = await api(`/apps/${APP_ID}/appStoreVersions?limit=3`);
  const v = versions.data?.[0];
  if (!v) return console.log("No version found");
  const versionId = v.id;
  
  // Get localizations
  const locs = await api(`/appStoreVersions/${versionId}/appStoreVersionLocalizations`);
  const locId = locs.data?.[0]?.id;

  // Get screenshot sets with screenshots
  console.log("=== SCREENSHOT SETS & COUNTS ===");
  const sets = await api(`/appStoreVersionLocalizations/${locId}/appScreenshotSets`);
  for (const s of sets.data || []) {
    const screenshots = await api(`/appScreenshotSets/${s.id}/appScreenshots`);
    console.log(`  ${s.attributes.screenshotDisplayType}: ${screenshots.data?.length || 0} screenshots`);
    for (const ss of screenshots.data || []) {
      console.log(`    - ${ss.attributes.fileName} (${ss.attributes.fileSize} bytes, state: ${ss.attributes.assetDeliveryState?.state})`);
    }
  }

  // Get app review info
  console.log("\n=== VERSION REVIEW DETAIL ===");
  console.log(`Version: ${v.attributes.versionString}`);
  console.log(`State: ${v.attributes.appStoreState}`);
  console.log(`Release Type: ${v.attributes.releaseType}`);
  console.log(`Copyright: ${v.attributes.copyright}`);
  console.log(`Review Type: ${v.attributes.reviewType}`);
  console.log(`Created: ${v.attributes.createdDate}`);
  
  // Get app store review detail (contact info, demo account, notes)
  try {
    const review = await api(`/appStoreVersions/${versionId}/appStoreReviewDetail`);
    const ra = review.data?.attributes;
    if (ra) {
      console.log("\n=== APP STORE REVIEW DETAIL ===");
      console.log(`Contact First Name: ${ra.contactFirstName}`);
      console.log(`Contact Last Name: ${ra.contactLastName}`);
      console.log(`Contact Phone: ${ra.contactPhone}`);
      console.log(`Contact Email: ${ra.contactEmail}`);
      console.log(`Demo Username: ${ra.demoAccountName}`);
      console.log(`Demo Password: ${redactSecret(ra.demoAccountPassword)}`);
      console.log(`Demo Required: ${ra.demoAccountRequired}`);
      console.log(`Notes: ${ra.notes}`);
      console.log(`Attachment: ${ra.attachment}`);
    }
  } catch (e) {
    console.log(`Review detail: ${e.message}`);
  }

  // Get app info for categories
  const appInfos = await api(`/apps/${APP_ID}/appInfos`);
  const latestInfo = appInfos.data?.[0];
  if (latestInfo) {
    const a = latestInfo.attributes;
    console.log("\n=== APP INFO ===");
    console.log(`App Store State: ${a.appStoreState}`);
    console.log(`App Store Age Rating: ${a.appStoreAgeRating}`);
    console.log(`Brazil Age Rating: ${a.brazilAgeRating}`);
    console.log(`Brazil Age Rating V2: ${a.brazilAgeRatingV2}`);
    console.log(`Kids Age Band: ${a.kidsAgeBand}`);

    // Get categories
    try {
      const cats = await api(`/appInfos/${latestInfo.id}/primaryCategory`);
      console.log(`Primary Category: ${cats.data?.attributes?.platforms} - ${cats.data?.id}`);
    } catch (e) {
      console.log(`Primary Category: ${e.message}`);
    }
    try {
      const cats2 = await api(`/appInfos/${latestInfo.id}/secondaryCategory`);
      console.log(`Secondary Category: ${cats2.data?.attributes?.platforms} - ${cats2.data?.id}`);
    } catch (e) {
      console.log(`Secondary Category: ${e.message}`);
    }
  }
}

main().catch(e => { console.error("ERROR:", e.message); process.exit(1); });
