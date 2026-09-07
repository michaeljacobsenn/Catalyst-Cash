// Whether the graphics that are not card art are actually there, are what they
// claim to be, and can actually be reached.
//
// F6 asks for the same discipline card art already has, applied to the four
// families card art does not cover:
//
//  1. Loyalty logos — hashed WebP files the catalog advertises by URL.
//  2. Bundled SVGs — the offline fallback shipped inside the app bundle.
//  3. Official brand icons — inline path data with a colour plate, drawn by
//     BrandMark rather than fetched.
//  4. Domain-backed graphics — merchant, institution, issuer and ticker marks
//     resolved remotely from a registered domain.
//
// Only the first two have bytes on disk. The third is data that renders without
// a network, so it is checkable in full. The fourth is fetched at runtime from
// a service this audit deliberately does not contact, so what is checkable is
// the shape of the registry, never the availability of the image.
//
// Reachability is derived from what BrandMark actually does, not assumed. An
// official icon suppresses the bundled fallback for the same merchant, so a
// bundled file every one of its identifiers shadows is shipped and never drawn.
// That is the same lesson the card-art audit learned in reverse: requiring a
// placement nothing asks for invented failures, and ignoring precedence hides
// real dead weight.
//
// What this deliberately does not establish: that a logo depicts the right
// brand, that it is the brand's current mark, that its licensing permits use,
// or that a remotely resolved graphic will load for any user. Those are
// reported as outstanding rather than granted from a hash.
//
// Pure model with injected IO, so the checks are testable without a repository
// and the CLI is the only part that touches disk.

// sha256 truncated to 12 hex characters, the same naming the card-art build uses.
const HASHED_LOYALTY_NAME = /^(?<slug>[a-z0-9-]+)\.(?<hash>[0-9a-f]{12})\.webp$/;
const BARE_DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const SVG_VIEW_BOX = /viewBox\s*=\s*"([^"]+)"/;
const HEX_COLOUR = /^#([0-9a-f]{6})$/i;
// A non-text graphic needs 3:1 against its own plate to stay distinguishable.
export const MINIMUM_GRAPHIC_CONTRAST = 3;

export const BRAND_ASSET_FINDING = Object.freeze({
  MISSING_FILE: "MISSING_FILE",
  IDENTITY_MISMATCH: "IDENTITY_MISMATCH",
  MUTABLE_ASSET_URL: "MUTABLE_ASSET_URL",
  UNSERVED_LOCAL_PATH: "UNSERVED_LOCAL_PATH",
  UNDECODABLE: "UNDECODABLE",
  DECODE_UNVERIFIED: "DECODE_UNVERIFIED",
  BUNDLED_DISAGREES_WITH_RELEASE: "BUNDLED_DISAGREES_WITH_RELEASE",
  SHADOWED_BUNDLED_ASSET: "SHADOWED_BUNDLED_ASSET",
  UNREADABLE_BUNDLED_ASSET: "UNREADABLE_BUNDLED_ASSET",
  NO_VIEW_BOX: "NO_VIEW_BOX",
  EXTERNAL_REFERENCE: "EXTERNAL_REFERENCE",
  EMBEDDED_SCRIPT: "EMBEDDED_SCRIPT",
  ICON_SHAPE_INVALID: "ICON_SHAPE_INVALID",
  ICON_CONTRAST_BELOW_MINIMUM: "ICON_CONTRAST_BELOW_MINIMUM",
  DOMAIN_SHAPE_INVALID: "DOMAIN_SHAPE_INVALID",
  DANGLING_DOMAIN_METADATA: "DANGLING_DOMAIN_METADATA",
});

function relativeLuminance(colour) {
  const match = HEX_COLOUR.exec(String(colour || "").trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((raw) => {
    const unit = raw / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/** WCAG contrast between two hex colours, or null when either cannot be read. */
export function contrastRatio(foreground, background) {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  if (a == null || b == null) return null;
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The file name a catalog logo URL points at, or null when it has none. */
export function assetFileName(url) {
  const text = String(url || "").trim();
  if (!text) return null;
  const name = text.split("?")[0].split("#")[0].split("/").pop();
  return name || null;
}

function auditLoyaltyLogos({ released, bundled, files, readAsset, bundledAssetIds }, finding) {
  const rows = [];
  const claimed = new Map();
  for (const program of released) {
    const name = assetFileName(program.logoUrl);
    const row = { id: program.id, file: name, origin: "release", findings: [] };
    rows.push(row);
    if (!name) continue;
    claimed.set(name, program.id);
    const parsed = HASHED_LOYALTY_NAME.exec(name);
    if (!parsed) {
      // A mutable name is cached forever under bytes that can change beneath it.
      row.findings.push(finding(BRAND_ASSET_FINDING.MUTABLE_ASSET_URL, `${name} is not content-addressed`));
      continue;
    }
    const asset = readAsset(name);
    if (!asset) {
      row.findings.push(finding(BRAND_ASSET_FINDING.MISSING_FILE, `${name} is advertised and absent`));
      continue;
    }
    row.decode = asset.decode;
    if (asset.hash !== parsed.groups.hash) {
      row.findings.push(finding(BRAND_ASSET_FINDING.IDENTITY_MISMATCH, `${name} holds ${asset.hash}`));
    }
    if (asset.decode === "CORRUPT") row.findings.push(finding(BRAND_ASSET_FINDING.UNDECODABLE, name));
    else if (asset.decode === "UNVERIFIED") row.findings.push(finding(BRAND_ASSET_FINDING.DECODE_UNVERIFIED, name));
  }
  for (const program of bundled) {
    const name = assetFileName(program.logoUrl);
    if (!name) continue;
    const row = { id: program.id, file: name, origin: "bundled", findings: [] };
    rows.push(row);
    if (!HASHED_LOYALTY_NAME.test(name)) {
      row.findings.push(finding(BRAND_ASSET_FINDING.MUTABLE_ASSET_URL, `${name} is not content-addressed`));
    }
    // A site-relative path is served by the marketing site, not by the app. The
    // resolver falls back to the image the bundle carries; where it carries
    // none, nothing on the app origin can answer the request.
    if (String(program.logoUrl).startsWith("/") && !bundledAssetIds.has(program.id)) {
      row.findings.push(finding(
        BRAND_ASSET_FINDING.UNSERVED_LOCAL_PATH,
        `${program.id} advertises ${program.logoUrl} and the app bundles no logo for it`,
      ));
    }
    const asset = readAsset(name);
    if (!asset) {
      row.findings.push(finding(BRAND_ASSET_FINDING.MISSING_FILE, `${name} is advertised and absent`));
      continue;
    }
    row.decode = asset.decode;
    const releasedName = assetFileName(released.find((entry) => entry.id === program.id)?.logoUrl);
    const releasedAsset = releasedName ? readAsset(releasedName) : null;
    // Offline and online users are shown the same program. Different bytes mean
    // they are shown different marks for it.
    if (releasedAsset && releasedAsset.hash !== asset.hash) {
      row.findings.push(finding(
        BRAND_ASSET_FINDING.BUNDLED_DISAGREES_WITH_RELEASE,
        `${name} differs from the released ${releasedName}`,
      ));
    }
  }
  // Kept for clients still holding an older release, never proposed for removal.
  const retained = files.filter((name) => !claimed.has(name)
    && !bundled.some((program) => assetFileName(program.logoUrl) === name)).sort();
  return { rows, retained, releasedWithLogo: released.length, bundledWithLogo: rows.filter((row) => row.origin === "bundled").length };
}

function auditBundledSvgs({ assets, readSvg, officialIconWins }, finding) {
  const rows = [];
  const byFile = new Map();
  for (const [kind, identifiers] of Object.entries(assets)) {
    for (const [identifier, file] of Object.entries(identifiers)) {
      const key = `${kind}/${file}`;
      if (!byFile.has(key)) byFile.set(key, { kind, file, identifiers: [], findings: [] });
      byFile.get(key).identifiers.push(identifier);
    }
  }
  for (const row of byFile.values()) {
    rows.push(row);
    const source = readSvg(row.kind, row.file);
    if (source == null) {
      row.findings.push(finding(BRAND_ASSET_FINDING.MISSING_FILE, `${row.kind}/${row.file} is referenced and absent`));
      continue;
    }
    const viewBox = SVG_VIEW_BOX.exec(source);
    if (!viewBox) row.findings.push(finding(BRAND_ASSET_FINDING.NO_VIEW_BOX, `${row.file} has no viewBox and cannot scale`));
    else row.viewBox = viewBox[1];
    if (/<script/i.test(source)) row.findings.push(finding(BRAND_ASSET_FINDING.EMBEDDED_SCRIPT, row.file));
    // A fallback that needs the network is not a fallback.
    if (/(?:href|src|xlink:href)\s*=\s*["'](?:https?:)?\/\//i.test(source)
      || /url\(\s*["']?(?:https?:)?\/\//i.test(source)) {
      row.findings.push(finding(BRAND_ASSET_FINDING.EXTERNAL_REFERENCE, `${row.file} points outside the bundle`));
    }
    row.reachableIdentifiers = row.identifiers.filter((identifier) => !officialIconWins(row.kind, identifier));
    if (row.reachableIdentifiers.length === 0) {
      row.findings.push(finding(
        BRAND_ASSET_FINDING.SHADOWED_BUNDLED_ASSET,
        `every identifier (${row.identifiers.sort().join(", ")}) resolves to an official icon instead`,
      ));
    }
  }
  return { rows: rows.sort((a, b) => a.file.localeCompare(b.file)) };
}

function auditOfficialIcons({ icons }, finding) {
  const rows = [];
  for (const [identifier, icon] of Object.entries(icons)) {
    const row = { identifier, findings: [] };
    rows.push(row);
    const viewBox = String(icon?.viewBox || "").trim().split(/\s+/).map(Number);
    if (viewBox.length !== 4 || viewBox.some((value) => !Number.isFinite(value)) || viewBox[2] <= 0 || viewBox[3] <= 0) {
      row.findings.push(finding(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID, `${identifier} viewBox is ${icon?.viewBox}`));
    }
    if (typeof icon?.path !== "string" || icon.path.trim().length === 0 || !/^[Mm]/.test(icon.path.trim())) {
      row.findings.push(finding(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID, `${identifier} path does not start a subpath`));
    }
    if (!(Number(icon?.scale) > 0) || Number(icon?.scale) > 1) {
      row.findings.push(finding(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID, `${identifier} scale is ${icon?.scale}`));
    }
    const ratio = contrastRatio(icon?.fill, icon?.background);
    row.contrast = ratio == null ? null : Number(ratio.toFixed(2));
    if (ratio == null) {
      row.findings.push(finding(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID, `${identifier} fill or background is not a hex colour`));
    } else if (ratio < MINIMUM_GRAPHIC_CONTRAST) {
      row.findings.push(finding(
        BRAND_ASSET_FINDING.ICON_CONTRAST_BELOW_MINIMUM,
        `${identifier} draws ${icon.fill} on ${icon.background} at ${row.contrast}:1`,
      ));
    }
  }
  return { rows: rows.sort((a, b) => a.identifier.localeCompare(b.identifier)) };
}

function auditDomains({ domains, domainMetadata }, finding) {
  const rows = [];
  const inUse = new Set();
  for (const [kind, entries] of Object.entries(domains)) {
    for (const [identifier, domain] of Object.entries(entries)) {
      inUse.add(domain);
      if (BARE_DOMAIN.test(String(domain))) continue;
      const row = { kind, identifier, domain, findings: [] };
      rows.push(row);
      // A scheme, a path or an uppercase host all mean the resolver builds a
      // URL that is not the one the registry appears to promise.
      row.findings.push(finding(BRAND_ASSET_FINDING.DOMAIN_SHAPE_INVALID, `${kind}:${identifier} maps to "${domain}"`));
    }
  }
  for (const domain of Object.keys(domainMetadata || {})) {
    if (inUse.has(domain)) continue;
    const row = { kind: "metadata", identifier: domain, domain, findings: [] };
    rows.push(row);
    row.findings.push(finding(BRAND_ASSET_FINDING.DANGLING_DOMAIN_METADATA, `${domain} is described but never mapped to`));
  }
  const counts = Object.fromEntries(Object.entries(domains).map(([kind, entries]) => [kind, Object.keys(entries).length]));
  return { rows, counts, total: Object.values(counts).reduce((sum, value) => sum + value, 0) };
}

/**
 * Audit every non-card-art graphic family.
 *
 * `officialIconWins(kind, identifier)` must come from the real resolver: what
 * is reachable is a property of BrandMark, not of this file.
 */
export function buildBrandAssetIntegrityReport({
  loyalty,
  bundledSvgs,
  officialIcons,
  domains,
  domainMetadata,
}) {
  const findings = [];
  const record = (family) => (code, detail) => {
    const entry = { family, code, detail };
    findings.push(entry);
    return entry;
  };
  const families = {
    loyaltyLogos: auditLoyaltyLogos(loyalty, record("loyaltyLogos")),
    bundledSvgs: auditBundledSvgs(bundledSvgs, record("bundledSvgs")),
    officialIcons: auditOfficialIcons({ icons: officialIcons }, record("officialIcons")),
    domains: auditDomains({ domains, domainMetadata }, record("domains")),
  };
  const rows = Object.values(families).flatMap((family) => family.rows);
  const decodeUnverifiedCount = findings
    .filter((entry) => entry.code === BRAND_ASSET_FINDING.DECODE_UNVERIFIED).length;
  return {
    families,
    findings,
    findingCount: findings.length,
    // One broken subject commonly raises two or three assertions; a finding
    // count read as a count of broken graphics overstates it.
    affectedSubjectCount: rows.filter((row) => row.findings.length > 0).length,
    subjectCount: rows.length,
    decodeUnverifiedCount,
    // A decoder-unavailable environment must not certify success.
    integrityFullyVerified: findings.length === 0,
    notEstablishedHere: [
      "that a graphic depicts the correct brand, or the brand's current mark",
      "that its licensing permits the use this product makes of it",
      "that a remotely resolved merchant, institution, issuer or ticker mark loads for any user",
      "that the served copies match these bytes — this reads the repository, not a CDN",
    ],
  };
}
