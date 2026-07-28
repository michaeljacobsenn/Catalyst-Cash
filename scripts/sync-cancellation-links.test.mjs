import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  extractCancellationLinksSource,
  renderCancellationLinksCatalog,
  writeCatalogAtomically,
} from "./sync-cancellation-links.mjs";

function fixtureSource(extraProperty = "") {
  const rows = Array.from({ length: 100 }, (_, index) => (
    "  \"service-" + index + "\": \"https://example.com/manage/" + index + "\","
  )).join("\n");
  return [
    "export const CANCELLATION_LINKS = {",
    rows,
    extraProperty,
    "};",
    "const CANCELLATION_LINKS_PAYLOAD_SCHEMA_VERSION = 1;",
    "const CANCELLATION_LINKS_PAYLOAD_VERSION = \"2026-07-27.1\";",
    "const CANCELLATION_LINKS_PAYLOAD_GENERATED_AT = \"2026-07-27T08:05:52.000Z\";",
    "",
  ].join("\n");
}

describe("cancellation-link catalog synchronization", () => {
  it("extracts only literal HTTPS aliases and version metadata", () => {
    const source = extractCancellationLinksSource(fixtureSource());
    expect(source).toMatchObject({
      schemaVersion: 1,
      version: "2026-07-27.1",
      generatedAt: "2026-07-27T08:05:52.000Z",
    });
    expect(Object.keys(source.links)).toHaveLength(100);
    expect(source.links["service-0"]).toBe("https://example.com/manage/0");
  });

  it("rejects duplicate, executable, and insecure entries", () => {
    expect(() => extractCancellationLinksSource(
      fixtureSource('  "service-0": "https://example.com/duplicate",'),
    )).toThrow(/Duplicate cancellation-link key/);
    expect(() => extractCancellationLinksSource(
      fixtureSource('  "insecure": "http://example.com/manage",'),
    )).toThrow(/credential-free HTTPS/);
    expect(() => extractCancellationLinksSource(
      fixtureSource("  ...dynamicLinks,"),
    )).toThrow(/literal property assignments/);
  });

  it("updates only catalog metadata and the cancellation-link replica", () => {
    const source = extractCancellationLinksSource(fixtureSource());
    const rendered = renderCancellationLinksCatalog({
      version: "old",
      generatedAt: "old",
      OTHER: { preserved: true },
      CANCELLATION_LINKS: { old: "https://example.com/old" },
    }, source);
    expect(rendered.OTHER).toEqual({ preserved: true });
    expect(rendered.version).toBe(source.version);
    expect(rendered.generatedAt).toBe(source.generatedAt);
    expect(rendered.CANCELLATION_LINKS).toEqual(source.links);
  });

  it("writes atomically and refuses a symlink target", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cancellation-sync-"));
    const target = path.join(directory, "catalog.json");
    const victim = path.join(directory, "victim.json");
    try {
      fs.writeFileSync(target, "{\"old\":true}\n");
      writeCatalogAtomically(target, "{\"new\":true}\n");
      expect(fs.readFileSync(target, "utf8")).toBe("{\"new\":true}\n");

      fs.writeFileSync(victim, "{\"safe\":true}\n");
      fs.unlinkSync(target);
      fs.symlinkSync(victim, target);
      expect(() => writeCatalogAtomically(target, "{\"unsafe\":true}\n"))
        .toThrow(/non-symlink/);
      expect(fs.readFileSync(victim, "utf8")).toBe("{\"safe\":true}\n");
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
