import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium } from "playwright";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const KIT = path.join(ROOT, "docs", "marketing", "social-media-kit");
const TEMPLATE = path.join(KIT, "source", "social-media-kit.html");
const PROFILES = path.join(KIT, "profiles");
const BANNERS = path.join(KIT, "banners");

const assets = [
  { file: "profiles/universal-profile-1024x1024.png", width: 1024, height: 1024, kind: "profile", variant: "universal" },
  { file: "profiles/x-profile-400x400.png", width: 400, height: 400, kind: "profile", variant: "x" },
  { file: "profiles/linkedin-company-logo-400x400.png", width: 400, height: 400, kind: "profile", variant: "linkedin-company" },
  { file: "profiles/facebook-page-profile-320x320.png", width: 320, height: 320, kind: "profile", variant: "facebook" },
  { file: "profiles/youtube-profile-800x800.png", width: 800, height: 800, kind: "profile", variant: "youtube" },
  { file: "profiles/youtube-video-watermark-150x150.png", width: 150, height: 150, kind: "profile", variant: "youtube" },
  { file: "profiles/instagram-profile-1080x1080.png", width: 1080, height: 1080, kind: "profile", variant: "instagram" },
  { file: "profiles/threads-profile-1080x1080.png", width: 1080, height: 1080, kind: "profile", variant: "threads" },
  { file: "profiles/tiktok-profile-1080x1080.png", width: 1080, height: 1080, kind: "profile", variant: "tiktok" },
  { file: "profiles/reddit-community-icon-512x512.png", width: 512, height: 512, kind: "profile", variant: "reddit" },
  { file: "profiles/discord-server-icon-512x512.png", width: 512, height: 512, kind: "profile", variant: "discord" },
  { file: "profiles/bluesky-profile-1000x1000.png", width: 1000, height: 1000, kind: "profile", variant: "bluesky" },
  { file: "profiles/pinterest-profile-600x600.png", width: 600, height: 600, kind: "profile", variant: "pinterest" },
  { file: "profiles/mastodon-profile-400x400.png", width: 400, height: 400, kind: "profile", variant: "mastodon" },

  { file: "banners/x-header-1500x500.png", width: 1500, height: 500, kind: "banner", variant: "x" },
  { file: "banners/linkedin-company-cover-4200x700.jpg", width: 4200, height: 700, kind: "banner", variant: "linkedin-company", quality: 94 },
  { file: "banners/linkedin-founder-banner-1584x396.png", width: 1584, height: 396, kind: "banner", variant: "linkedin-founder" },
  { file: "banners/youtube-channel-banner-2560x1440.jpg", width: 2560, height: 1440, kind: "banner", variant: "youtube", quality: 94 },
  { file: "banners/facebook-cover-851x315.jpg", width: 851, height: 315, kind: "banner", variant: "facebook", quality: 90 },
  { file: "banners/facebook-cover-retina-1702x630.png", width: 1702, height: 630, kind: "banner", variant: "facebook" },
  { file: "banners/reddit-community-banner-1080x128.png", width: 1080, height: 128, kind: "banner", variant: "reddit" },
  { file: "banners/discord-server-banner-960x540.png", width: 960, height: 540, kind: "banner", variant: "discord" },
  { file: "banners/pinterest-profile-cover-1600x900.jpg", width: 1600, height: 900, kind: "banner", variant: "pinterest", quality: 94 },
  { file: "banners/bluesky-profile-banner-1500x500.png", width: 1500, height: 500, kind: "banner", variant: "bluesky" },
  { file: "banners/mastodon-profile-header-1500x500.png", width: 1500, height: 500, kind: "banner", variant: "mastodon" }
];

function escapeXml(value) {
  return value.replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;"
  })[character]);
}

function labelSvg(text, width, height, fontSize = 24) {
  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#0b0f18"/>
      <text x="20" y="${Math.round(height * 0.62)}" fill="#e9eef7" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="700">${escapeXml(text)}</text>
    </svg>`
  );
}

async function createBannerPreview() {
  const bannerAssets = assets.filter((asset) => asset.kind === "banner");
  const columns = 2;
  const cellWidth = 840;
  const cellHeight = 310;
  const gap = 24;
  const rows = Math.ceil(bannerAssets.length / columns);
  const width = columns * cellWidth + (columns + 1) * gap;
  const height = rows * cellHeight + (rows + 1) * gap;
  const composites = [];

  for (const [index, asset] of bannerAssets.entries()) {
    const left = gap + (index % columns) * (cellWidth + gap);
    const top = gap + Math.floor(index / columns) * (cellHeight + gap);
    const preview = await sharp(path.join(KIT, asset.file))
      .resize({ width: cellWidth, height: 250, fit: "contain", background: "#070a11" })
      .toBuffer();
    composites.push({ input: preview, left, top });
    composites.push({ input: labelSvg(asset.file.replace("banners/", ""), cellWidth, 60, 21), left, top: top + 250 });
  }

  await sharp({ create: { width, height, channels: 3, background: "#05070d" } })
    .composite(composites)
    .jpeg({ quality: 90 })
    .toFile(path.join(KIT, "PREVIEW-banners-do-not-upload.jpg"));
}

async function createProfilePreview() {
  const profileAssets = assets.filter((asset) => asset.kind === "profile");
  const columns = 5;
  const cellWidth = 292;
  const cellHeight = 350;
  const gap = 20;
  const rows = Math.ceil(profileAssets.length / columns);
  const width = columns * cellWidth + (columns + 1) * gap;
  const height = rows * cellHeight + (rows + 1) * gap;
  const composites = [];

  for (const [index, asset] of profileAssets.entries()) {
    const left = gap + (index % columns) * (cellWidth + gap);
    const top = gap + Math.floor(index / columns) * (cellHeight + gap);
    const preview = await sharp(path.join(KIT, asset.file))
      .resize({ width: 250, height: 250, fit: "contain" })
      .toBuffer();
    composites.push({ input: preview, left: left + 21, top });
    composites.push({ input: labelSvg(asset.file.replace("profiles/", ""), cellWidth, 90, 12), left, top: top + 250 });
  }

  await sharp({ create: { width, height, channels: 3, background: "#05070d" } })
    .composite(composites)
    .png()
    .toFile(path.join(KIT, "PREVIEW-profiles-do-not-upload.png"));
}

async function main() {
  await Promise.all([
    fs.mkdir(PROFILES, { recursive: true }),
    fs.mkdir(BANNERS, { recursive: true })
  ]);

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ colorScheme: "dark", deviceScaleFactor: 1 });

  for (const asset of assets) {
    await page.setViewportSize({ width: asset.width, height: asset.height });
    const url = pathToFileURL(TEMPLATE);
    url.searchParams.set("kind", asset.kind);
    url.searchParams.set("variant", asset.variant);
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__assetReady === true);

    const brokenImages = await page.locator("img").evaluateAll((images) =>
      images
        .filter((image) => !image.complete || image.naturalWidth === 0 || image.naturalHeight === 0)
        .map((image) => image.getAttribute("src"))
    );
    if (brokenImages.length) {
      throw new Error(`${asset.file} has broken images: ${brokenImages.join(", ")}`);
    }

    const output = path.join(KIT, asset.file);
    const type = output.endsWith(".jpg") ? "jpeg" : "png";
    await page.screenshot({
      path: output,
      type,
      quality: type === "jpeg" ? asset.quality || 92 : undefined,
      animations: "disabled"
    });

    const metadata = await sharp(output).metadata();
    if (metadata.width !== asset.width || metadata.height !== asset.height) {
      throw new Error(`${asset.file} rendered at ${metadata.width}x${metadata.height}`);
    }
    console.log(`Rendered ${asset.file}`);
  }

  await browser.close();
  await Promise.all([createBannerPreview(), createProfilePreview()]);

  const manifest = {
    generatedAt: new Date().toISOString(),
    source: "docs/marketing/social-media-kit/source/social-media-kit.html",
    assets: assets.map(({ quality, ...asset }) => asset)
  };
  await fs.writeFile(path.join(KIT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
