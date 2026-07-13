import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium } from "playwright";


const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE_INDEX = path.join(ROOT, "site", "index.html");
const SITE_STYLE = path.join(ROOT, "site", "style.css");


function option(name, fallback = "") {
  const prefix = `--${name}=`;
  const match = process.argv.slice(2).find((argument) => argument.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}


async function main() {
  const sourceDir = path.resolve(option("source-dir"));
  const outputDir = path.resolve(option("output-dir"));
  const deviceWidth = Number(option("width", "800"));
  const requestedFiles = option("files")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

  if (!sourceDir || !outputDir || !requestedFiles.length) {
    throw new Error("Expected --source-dir, --output-dir, and --files arguments.");
  }
  if (!Number.isFinite(deviceWidth) || deviceWidth <= 0) {
    throw new Error("--width must be a positive number.");
  }

  await fs.mkdir(outputDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1200, height: 3000 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
  });

  await page.route(/^https?:\/\//, (route) => route.abort());
  await page.goto(pathToFileURL(SITE_INDEX).href, { waitUntil: "domcontentloaded" });
  await page.addStyleTag({ content: await fs.readFile(SITE_STYLE, "utf8") });

  const deviceMarkup = await page.locator(".device").first().evaluate((device) => device.outerHTML);

  for (const fileName of requestedFiles) {
    const sourcePath = path.join(sourceDir, fileName);
    const outputPath = path.join(outputDir, fileName);
    const imageData = await fs.readFile(sourcePath);
    const imageUrl = `data:image/png;base64,${imageData.toString("base64")}`;

    await page.evaluate(
      ({ deviceMarkup, deviceWidth, imageUrl }) => {
        document.body.replaceChildren();
        document.documentElement.style.cssText = "background:transparent!important;overflow:visible!important";
        document.body.style.cssText = "margin:0!important;background:transparent!important;overflow:visible!important";

        const captureShell = document.createElement("div");
        captureShell.id = "app-store-phone-capture";
        captureShell.style.cssText = "display:inline-block;padding:16px;background:transparent";
        captureShell.innerHTML = deviceMarkup;
        document.body.append(captureShell);

        const device = captureShell.querySelector(".device");
        const screenshot = captureShell.querySelector(".device-screen img");
        device.style.setProperty("--w", `${deviceWidth}px`, "important");
        device.style.setProperty("transform", "none", "important");
        screenshot.removeAttribute("width");
        screenshot.removeAttribute("height");
        screenshot.removeAttribute("srcset");
        screenshot.src = imageUrl;
      },
      { deviceMarkup, deviceWidth, imageUrl },
    );

    await page.locator("#app-store-phone-capture img").evaluate((image) => {
      if (image.complete && image.naturalWidth > 0) return;
      return new Promise((resolve, reject) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", () => reject(new Error("Phone screenshot failed to load.")), { once: true });
      });
    });

    await page.locator("#app-store-phone-capture").screenshot({
      path: outputPath,
      omitBackground: true,
      animations: "disabled",
    });
    console.log(outputPath);
  }

  await browser.close();
}


main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
