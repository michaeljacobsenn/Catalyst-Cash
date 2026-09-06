import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { stripPhantomRetina } from "./repair-phantom-retina.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE_COMMIT = "b05c19fdd03454eac7401f2e716bd42526800d0d";
const show = (relative) => execFileSync("git", ["show", `${SOURCE_COMMIT}:${relative}`], {
  cwd: ROOT,
  encoding: "utf8",
});
const parseManifest = (source) => JSON.parse(source.slice(source.indexOf("{"), source.lastIndexOf("}") + 1));
const readServed = (fileName) => {
  try {
    return fs.readFileSync(path.join(ROOT, "site/img/card-art", fileName));
  } catch {
    return null;
  }
};
const currentCatalog = (relative) => JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));

describe("phantom retina repair is a reproducible metadata-only transform", () => {
  it("derives both exact catalog mirrors from the committed source", () => {
    const publicSource = JSON.parse(show("public/data/catalog.json"));
    const siteSource = JSON.parse(show("site/data/catalog.json"));
    const publicRepair = stripPhantomRetina(publicSource.CARD_ART, readServed);
    const siteRepair = stripPhantomRetina(siteSource.CARD_ART, readServed);
    expect(publicRepair.removed).toHaveLength(44);
    expect(siteRepair.removed).toEqual(publicRepair.removed);

    const publicTarget = currentCatalog("public/data/catalog.json");
    const siteTarget = currentCatalog("site/data/catalog.json");
    expect(publicTarget).toEqual(siteTarget);
    expect(publicTarget.CARD_ART).toEqual(publicRepair.manifest);
    expect(siteTarget.CARD_ART).toEqual(siteRepair.manifest);

    const withoutCardArt = ({ CARD_ART: _cardArt, ...rest }) => rest;
    expect(withoutCardArt(publicTarget)).toEqual(withoutCardArt(publicSource));
    expect(withoutCardArt(siteTarget)).toEqual(withoutCardArt(siteSource));

    for (const { key, retinaPath } of publicRepair.removed) {
      const { retinaPath: _removed, ...sourceEntry } = publicSource.CARD_ART[key];
      expect(publicTarget.CARD_ART[key]).toEqual(sourceEntry);
      expect(fs.existsSync(path.join(ROOT, "site/img/card-art", path.basename(retinaPath)))).toBe(true);
    }
    expect(stripPhantomRetina(publicTarget.CARD_ART, readServed).removed).toEqual([]);
  });

  it("derives the exact bundled manifest and retains every old retina file", () => {
    const source = parseManifest(show("src/modules/cardArt/manifest.js"));
    const repair = stripPhantomRetina(source, readServed);
    const target = (async () => import(path.join(ROOT, "src/modules/cardArt/manifest.js")))();
    expect(repair.removed).toHaveLength(6);
    return target.then(({ CARD_ART_MANIFEST }) => {
      expect(CARD_ART_MANIFEST).toEqual(repair.manifest);
      for (const { key, retinaPath } of repair.removed) {
        const { retinaPath: _removed, ...sourceEntry } = source[key];
        expect(CARD_ART_MANIFEST[key]).toEqual(sourceEntry);
        expect(fs.existsSync(path.join(ROOT, "site/img/card-art", path.basename(retinaPath)))).toBe(true);
      }
      expect(stripPhantomRetina(CARD_ART_MANIFEST, readServed).removed).toEqual([]);
    });
  });

  it("preserves every source and sourcedAt value", () => {
    const source = JSON.parse(show("public/data/catalog.json")).CARD_ART;
    const target = currentCatalog("public/data/catalog.json").CARD_ART;
    expect(Object.keys(target)).toEqual(Object.keys(source));
    for (const key of Object.keys(source)) {
      expect(target[key].source).toBe(source[key].source);
      expect(target[key].sourcedAt).toBe(source[key].sourcedAt);
    }
  });
});
