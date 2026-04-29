#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const distDir = path.join(root, "dist");
const iosAppDir = path.join(root, "ios", "App", "App");
const iosPublicDir = path.join(iosAppDir, "public");
const capacitorConfigSrc = path.join(root, "capacitor.config.json");
const capacitorConfigDest = path.join(iosAppDir, "capacitor.config.json");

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

fs.rmSync(iosPublicDir, { recursive: true, force: true });
fs.mkdirSync(iosPublicDir, { recursive: true });
fs.cpSync(distDir, iosPublicDir, { recursive: true });
assertCopiedBundleComplete();

if (fs.existsSync(capacitorConfigSrc)) {
  fs.copyFileSync(capacitorConfigSrc, capacitorConfigDest);
}

console.log("✅ Copied dist/ to ios/App/App/public");
console.log("✅ Updated ios/App/App/capacitor.config.json");
