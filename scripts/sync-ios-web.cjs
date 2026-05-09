#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const distDir = path.join(root, "dist");
const iosAppDir = path.join(root, "ios", "App", "App");
const iosPublicDir = path.join(iosAppDir, "public");
const capacitorConfigSrc = path.join(root, "capacitor.config.json");
const capacitorConfigDest = path.join(iosAppDir, "capacitor.config.json");
const capacitorCordovaConfigDest = path.join(iosAppDir, "config.xml");

if (!fs.existsSync(distDir)) {
  console.error("❌ dist/ does not exist. Run the web build first.");
  process.exit(1);
}

function listRelativeFiles(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }

  const files = [];
  const stack = [dir];

  while (stack.length > 0) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });

    for (const entry of entries) {
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(absolutePath);
      } else if (entry.isFile()) {
        files.push(path.relative(dir, absolutePath));
      }
    }
  }

  return files.sort();
}

function assertCopiedBundleComplete() {
  const distFiles = listRelativeFiles(distDir);
  const iosFiles = new Set(listRelativeFiles(iosPublicDir));
  const missingFiles = distFiles.filter((file) => !iosFiles.has(file));

  const indexPath = path.join(iosPublicDir, "index.html");
  const indexHtml = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : "";
  const referencedAssets = Array.from(
    indexHtml.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g),
    (match) => match[1],
  );
  const missingReferencedAssets = referencedAssets.filter(
    (assetPath) => !fs.existsSync(path.join(iosPublicDir, assetPath)),
  );

  if (missingFiles.length > 0 || missingReferencedAssets.length > 0) {
    const details = [];

    if (missingFiles.length > 0) {
      details.push(
        `Missing ${missingFiles.length} copied file(s), including:`,
        ...missingFiles.slice(0, 12).map((file) => `  - ${file}`),
      );
    }

    if (missingReferencedAssets.length > 0) {
      details.push(
        `index.html references ${missingReferencedAssets.length} missing asset(s):`,
        ...missingReferencedAssets.map((file) => `  - ${file}`),
      );
    }

    console.error("❌ iOS web asset sync is incomplete.");
    console.error(details.join("\n"));
    process.exit(1);
  }
}

function assertRevenueCatKeyPresent() {
  if (process.env.ALLOW_MISSING_REVENUECAT_KEY === "1") return;

  const searchableExtensions = new Set([".html", ".js", ".mjs", ".css"]);
  const bundleFiles = listRelativeFiles(iosPublicDir).filter((file) =>
    searchableExtensions.has(path.extname(file)),
  );
  const hasRevenueCatKey = bundleFiles.some((file) => {
    const contents = fs.readFileSync(path.join(iosPublicDir, file), "utf8");
    return /appl_[A-Za-z0-9]{20,}/.test(contents);
  });

  if (!hasRevenueCatKey) {
    console.error("❌ iOS web bundle is missing the RevenueCat public SDK key.");
    console.error("Add VITE_REVENUECAT_KEY to .env.local or export it before running npm run sync:native.");
    console.error("Set ALLOW_MISSING_REVENUECAT_KEY=1 only for a deliberate non-IAP development build.");
    process.exit(1);
  }
}

fs.rmSync(iosPublicDir, { recursive: true, force: true });
fs.mkdirSync(iosPublicDir, { recursive: true });
fs.cpSync(distDir, iosPublicDir, { recursive: true });
assertCopiedBundleComplete();
assertRevenueCatKeyPresent();

if (fs.existsSync(capacitorConfigSrc)) {
  fs.copyFileSync(capacitorConfigSrc, capacitorConfigDest);
}

fs.writeFileSync(
  capacitorCordovaConfigDest,
  [
    "<?xml version='1.0' encoding='utf-8'?>",
    '<widget version="1.0.0" xmlns="http://www.w3.org/ns/widgets" xmlns:cdv="http://cordova.apache.org/ns/1.0">',
    '  <access origin="*" />',
    "</widget>",
    "",
  ].join("\n"),
);

console.log("✅ Copied dist/ to ios/App/App/public");
console.log("✅ Updated ios/App/App/capacitor.config.json");
console.log("✅ Updated ios/App/App/config.xml");
