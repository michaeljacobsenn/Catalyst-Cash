// Whether the graphics that are not card art are actually there, are what they
// claim to be, and can actually be drawn.
//
// F6 asks for card art's discipline applied to the four families it does not
// cover: loyalty logos, the bundled SVG fallbacks, the inline official brand
// icons, and the domain-backed merchant/institution/issuer/ticker marks.
//
// Two rules this file learned the hard way.
//
// A structural smell test is not a check. Looking for a viewBox substring and
// an http reference passed an unterminated SVG with invalid path data, and
// passed a fallback whose only image was `href="missing.png"`. Renderability is
// now answered by a real renderer, path data by a real grammar, and a reference
// by an explicit local-resource policy: a bundled fallback may reach an
// in-document fragment or a data URI and nothing else.
//
// A missing capability is not a pass. Where no renderer is available the result
// is unresolved, and unresolved is not clean.
//
// Three kinds of answer, deliberately kept apart:
//
//   findings    byte and structure obligations — these fail the audit
//   advisories  policy and review signals — naming, shadowing, contrast
//   what is not establishable here at all — origin, licensing, delivery
//
// Reachability comes from what BrandMark does, not from an assumption: an
// official icon suppresses the bundled fallback for the same merchant.
//
// Pure model with injected IO, so the checks are testable without a repository
// and the CLI is the only part that touches disk.

const HASHED_NAME = /^(?<slug>[a-z0-9-]+)\.(?<hash>[0-9a-f]{12})\.webp$/;
const SAFE_ASSET_NAME = /^[a-z0-9][a-z0-9.@-]*\.webp$/;
const BARE_DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const SVG_VIEW_BOX = /viewBox\s*=\s*"([^"]+)"/;
const HEX_COLOUR = /^#([0-9a-f]{6})$/i;
const SVG_REFERENCE = /(?:xlink:href|href|src)\s*=\s*["']([^"']*)["']/gi;
const CSS_REFERENCE = /url\(\s*["']?([^"')]+)/gi;
const LOYALTY_PATH = "/img/loyalty-logos/";
const SERVED_ORIGIN = "https://catalystcash.app";
// A non-text graphic below this is worth a look. It is a review signal, not a
// universal rule: a brand mark's applicable criterion depends on the role it
// plays where it is rendered.
export const GRAPHIC_CONTRAST_REVIEW_RATIO = 3;

export const BRAND_ASSET_FINDING = Object.freeze({
  MISSING_FILE: "MISSING_FILE",
  IDENTITY_MISMATCH: "IDENTITY_MISMATCH",
  UNDECODABLE: "UNDECODABLE",
  DECODE_UNVERIFIED: "DECODE_UNVERIFIED",
  UNVERIFIABLE_ASSET_ORIGIN: "UNVERIFIABLE_ASSET_ORIGIN",
  UNSERVED_LOCAL_PATH: "UNSERVED_LOCAL_PATH",
  BUNDLED_DISAGREES_WITH_RELEASE: "BUNDLED_DISAGREES_WITH_RELEASE",
  INVENTORY_UNREADABLE: "INVENTORY_UNREADABLE",
  NO_VIEW_BOX: "NO_VIEW_BOX",
  EXTERNAL_REFERENCE: "EXTERNAL_REFERENCE",
  UNRESOLVED_LOCAL_REFERENCE: "UNRESOLVED_LOCAL_REFERENCE",
  EMBEDDED_SCRIPT: "EMBEDDED_SCRIPT",
  UNRENDERABLE: "UNRENDERABLE",
  RENDERS_BLANK: "RENDERS_BLANK",
  RENDER_UNVERIFIED: "RENDER_UNVERIFIED",
  ICON_SHAPE_INVALID: "ICON_SHAPE_INVALID",
  ICON_PATH_INVALID: "ICON_PATH_INVALID",
  DOMAIN_SHAPE_INVALID: "DOMAIN_SHAPE_INVALID",
  DANGLING_DOMAIN_METADATA: "DANGLING_DOMAIN_METADATA",
});

export const BRAND_ASSET_ADVISORY = Object.freeze({
  MUTABLE_ASSET_URL: "MUTABLE_ASSET_URL",
  SHADOWED_BUNDLED_ASSET: "SHADOWED_BUNDLED_ASSET",
  ICON_CONTRAST_FOR_REVIEW: "ICON_CONTRAST_FOR_REVIEW",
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

const PATH_ARGUMENTS = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const NUMBER_AT = /^[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/;

/**
 * Whether `d` is SVG path data a renderer will actually draw.
 *
 * A scanner rather than a split-and-count, for two reasons a count gets wrong.
 *
 * The arc command's two flags are single characters and are commonly written
 * with no separator at all — `a4.59 4.59 0 004.613 4.494` is rx ry rotation,
 * flag 0, flag 0, then x y. Counting numbers reads `004.613` as one value and
 * calls three perfectly good brand icons broken.
 *
 * And `e` is a command letter to a splitter and an exponent to a renderer:
 * splitting on letters tore `M1e1 10` in half and rejected valid data.
 *
 * A renderer that meets invalid path data skips the path and produces a blank
 * image rather than an error, so this answers the grammar and the blank result
 * is checked separately.
 */
export function isValidPathData(value) {
  let rest = String(value ?? "").trim();
  if (!rest || !/^[Mm]/.test(rest)) return false;
  if (/[^MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]/.test(rest)) return false;
  const skipSeparators = () => { rest = rest.replace(/^[\s,]+/, ""); };
  while (rest.length > 0) {
    const command = rest[0];
    const expected = PATH_ARGUMENTS[command.toLowerCase()];
    if (expected === undefined) return false;
    const arc = command.toLowerCase() === "a";
    rest = rest.slice(1);
    skipSeparators();
    if (expected === 0) continue;
    do {
      for (let index = 0; index < expected; index += 1) {
        skipSeparators();
        if (arc && (index === 3 || index === 4)) {
          if (rest[0] !== "0" && rest[0] !== "1") return false;
          rest = rest.slice(1);
          continue;
        }
        const number = NUMBER_AT.exec(rest);
        if (!number) return false;
        rest = rest.slice(number[0].length);
      }
      skipSeparators();
      // A command's arguments may repeat; the next token decides whether this is
      // another group or the next command.
    } while (rest.length > 0 && NUMBER_AT.test(rest));
  }
  return true;
}

/**
 * Where a loyalty logo URL can be checked, if anywhere.
 *
 * A file name alone says nothing about an arbitrary origin: a hash in the name
 * of a URL this repository does not serve proves only that somebody wrote a
 * hash-shaped string.
 */
export function classifyLoyaltyLogoUrl(url) {
  const text = String(url || "").trim();
  const served = `${SERVED_ORIGIN}${LOYALTY_PATH}`;
  const name = text.startsWith(LOYALTY_PATH) ? text.slice(LOYALTY_PATH.length)
    : text.startsWith(served) ? text.slice(served.length)
    : null;
  if (name == null) return { location: "UNVERIFIABLE", name: null };
  if (!SAFE_ASSET_NAME.test(name)) return { location: "UNVERIFIABLE", name: null };
  return { location: text.startsWith(LOYALTY_PATH) ? "SITE_RELATIVE" : "SERVED", name };
}

/** Presence, identity and decode for one named file, whatever its naming policy. */
function checkAsset(name, readAsset, finding) {
  const asset = readAsset(name);
  if (!asset) {
    finding(BRAND_ASSET_FINDING.MISSING_FILE, `${name} is advertised and absent`);
    return null;
  }
  const parsed = HASHED_NAME.exec(name);
  if (parsed && asset.hash !== parsed.groups.hash) {
    finding(BRAND_ASSET_FINDING.IDENTITY_MISMATCH, `${name} holds ${asset.hash}`);
  }
  if (asset.decode === "CORRUPT") finding(BRAND_ASSET_FINDING.UNDECODABLE, name);
  else if (asset.decode !== "DECODED") finding(BRAND_ASSET_FINDING.DECODE_UNVERIFIED, name);
  return asset;
}

function auditLoyaltyLogos({ released, bundledCatalog, bundledAssets, files, readAsset }, record) {
  const rows = [];
  const claimed = new Set();
  const bundledFileFor = new Map((bundledAssets.entries || []).map((entry) => [entry.catalogId, entry.file]));

  const auditClaim = (program, origin) => {
    const row = { id: program.id, origin, findings: [], advisories: [] };
    rows.push(row);
    const finding = record.finding(row);
    const { location, name } = classifyLoyaltyLogoUrl(program.logoUrl);
    row.file = name;
    if (location === "UNVERIFIABLE") {
      // Nothing in this repository serves it, so nothing here can establish it.
      finding(BRAND_ASSET_FINDING.UNVERIFIABLE_ASSET_ORIGIN, `${program.id} points at ${program.logoUrl}`);
      return row;
    }
    claimed.add(name);
    if (!HASHED_NAME.test(name)) {
      record.advisory(row)(BRAND_ASSET_ADVISORY.MUTABLE_ASSET_URL, `${name} is not content-addressed`);
    }
    // Checked regardless of the naming policy: a mutable name is a caching
    // question, not a reason to stop asking whether the file is there.
    const asset = checkAsset(name, readAsset, finding);
    if (asset) row.decode = asset.decode;
    if (location === "SITE_RELATIVE" && !bundledFileFor.has(program.id)) {
      // The marketing site serves this path and the app does not; with nothing
      // in the bundle to fall back to, the app cannot answer the request.
      finding(BRAND_ASSET_FINDING.UNSERVED_LOCAL_PATH,
        `${program.id} advertises ${program.logoUrl} and the app bundles no logo for it`);
    }
    return row;
  };

  for (const program of released) auditClaim(program, "release");
  for (const program of bundledCatalog) {
    const row = auditClaim(program, "bundled-catalog");
    const releasedClaim = released.find((entry) => entry.id === program.id);
    const releasedName = releasedClaim ? classifyLoyaltyLogoUrl(releasedClaim.logoUrl).name : null;
    const here = row.file ? readAsset(row.file) : null;
    const there = releasedName ? readAsset(releasedName) : null;
    // Offline and online users are shown the same program; different bytes mean
    // they are shown different marks for it.
    if (here && there && here.hash !== there.hash) {
      record.finding(row)(BRAND_ASSET_FINDING.BUNDLED_DISAGREES_WITH_RELEASE,
        `${row.file} differs from the released ${releasedName}`);
    }
  }

  // The files the app actually ships, read from the resolver's own inventory.
  for (const entry of bundledAssets.entries || []) {
    const row = { id: entry.catalogId, origin: "bundle", file: entry.file, findings: [], advisories: [] };
    rows.push(row);
    claimed.add(entry.file);
    const asset = checkAsset(entry.file, readAsset, record.finding(row));
    if (asset) row.decode = asset.decode;
  }

  // Files nothing currently advertises. Older clients may still hold their URLs,
  // so they are retention candidates to preserve — not a measured rollback
  // window, which would need to be established against what is deployed.
  const retentionCandidates = files.filter((name) => !claimed.has(name)).sort();
  return {
    rows,
    retentionCandidates,
    releasedClaims: released.length,
    bundledCatalogClaims: bundledCatalog.length,
    bundledAssetCount: (bundledAssets.entries || []).length,
  };
}

/** An SVG fallback may reach an in-document fragment or a data URI, and nothing else. */
function auditReferences(source, finding) {
  const seen = new Set();
  for (const pattern of [SVG_REFERENCE, CSS_REFERENCE]) {
    for (const match of source.matchAll(pattern)) {
      const reference = String(match[1] || "").trim();
      if (!reference || seen.has(reference)) continue;
      seen.add(reference);
      if (reference.startsWith("#") || /^data:/i.test(reference)) continue;
      if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(reference)) {
        finding(BRAND_ASSET_FINDING.EXTERNAL_REFERENCE, `points outside the bundle at ${reference}`);
      } else {
        // A fallback that needs another file is not a fallback: the bundle
        // carries the SVG and nothing beside it.
        finding(BRAND_ASSET_FINDING.UNRESOLVED_LOCAL_REFERENCE, `depends on ${reference}, which the bundle does not carry`);
      }
    }
  }
}

function auditRender(render, finding, subject) {
  if (!render || render.status === "UNVERIFIED") {
    finding(BRAND_ASSET_FINDING.RENDER_UNVERIFIED, `${subject} was not rendered: no renderer available`);
    return;
  }
  if (render.status === "UNRENDERABLE") {
    finding(BRAND_ASSET_FINDING.UNRENDERABLE, `${subject}: ${render.reason || "the renderer refused it"}`);
    return;
  }
  // A renderer skips a path it cannot parse and returns an empty image rather
  // than an error, so "it rendered" is not "it drew".
  if (render.ink === 0) finding(BRAND_ASSET_FINDING.RENDERS_BLANK, `${subject} draws nothing`);
}

function auditBundledSvgs({ assets, readSvg, renderSvg, officialIconWins }, record) {
  const byFile = new Map();
  for (const [kind, identifiers] of Object.entries(assets)) {
    for (const [identifier, file] of Object.entries(identifiers)) {
      const key = `${kind}/${file}`;
      if (!byFile.has(key)) byFile.set(key, { kind, file, identifiers: [], findings: [], advisories: [] });
      byFile.get(key).identifiers.push(identifier);
    }
  }
  const rows = [...byFile.values()];
  for (const row of rows) {
    const finding = record.finding(row);
    const source = readSvg(row.kind, row.file);
    if (source == null) {
      finding(BRAND_ASSET_FINDING.MISSING_FILE, `${row.kind}/${row.file} is referenced and absent`);
      continue;
    }
    const viewBox = SVG_VIEW_BOX.exec(source);
    if (!viewBox) finding(BRAND_ASSET_FINDING.NO_VIEW_BOX, `${row.file} has no viewBox and cannot scale`);
    else row.viewBox = viewBox[1];
    if (/<script/i.test(source)) finding(BRAND_ASSET_FINDING.EMBEDDED_SCRIPT, row.file);
    auditReferences(source, (code, detail) => finding(code, `${row.file} ${detail}`));
    const render = renderSvg(source);
    row.render = render?.status ?? "UNVERIFIED";
    auditRender(render, finding, row.file);
    row.reachableIdentifiers = row.identifiers.filter((identifier) => !officialIconWins(row.kind, identifier));
    if (row.reachableIdentifiers.length === 0) {
      record.advisory(row)(BRAND_ASSET_ADVISORY.SHADOWED_BUNDLED_ASSET,
        `every identifier (${row.identifiers.slice().sort().join(", ")}) resolves to an official icon instead`);
    }
  }
  return { rows: rows.sort((a, b) => a.file.localeCompare(b.file)) };
}

function auditOfficialIcons({ icons, renderSvg }, record) {
  const rows = [];
  for (const [identifier, icon] of Object.entries(icons)) {
    const row = { identifier, findings: [], advisories: [] };
    rows.push(row);
    const finding = record.finding(row);
    const viewBox = String(icon?.viewBox || "").trim().split(/\s+/).map(Number);
    const viewBoxValid = viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0;
    if (!viewBoxValid) finding(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID, `${identifier} viewBox is ${icon?.viewBox}`);
    if (!(Number(icon?.scale) > 0) || Number(icon?.scale) > 1) {
      finding(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID, `${identifier} scale is ${icon?.scale}`);
    }
    if (!isValidPathData(icon?.path)) {
      finding(BRAND_ASSET_FINDING.ICON_PATH_INVALID, `${identifier} path data is not drawable`);
    } else if (viewBoxValid) {
      // Drawn the way BrandMark draws it, so a path that parses and still paints
      // nothing is caught.
      const render = renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.viewBox}">`
        + `<path d="${icon.path}" fill="${icon.fill}"/></svg>`);
      row.render = render?.status ?? "UNVERIFIED";
      auditRender(render, finding, identifier);
    }
    const ratio = contrastRatio(icon?.fill, icon?.background);
    row.contrast = ratio == null ? null : Number(ratio.toFixed(2));
    if (ratio == null) {
      finding(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID, `${identifier} fill or background is not a hex colour`);
    } else if (ratio < GRAPHIC_CONTRAST_REVIEW_RATIO) {
      record.advisory(row)(BRAND_ASSET_ADVISORY.ICON_CONTRAST_FOR_REVIEW,
        `${identifier} draws ${icon.fill} on ${icon.background} at ${row.contrast}:1`);
    }
  }
  return { rows: rows.sort((a, b) => a.identifier.localeCompare(b.identifier)) };
}

/**
 * Every inventory this audit depends on, and whether it could be read whole.
 *
 * A partially readable inventory is an error, not a smaller inventory: silently
 * dropping entries turns an unchecked asset into a clean one.
 */
function auditInventories(inventories, record) {
  const rows = [];
  for (const inventory of inventories || []) {
    if (inventory.complete) continue;
    const row = { name: inventory.name, findings: [], advisories: [] };
    rows.push(row);
    record.finding(row)(BRAND_ASSET_FINDING.INVENTORY_UNREADABLE,
      `${inventory.name}: ${inventory.reason || "could not be read completely"}`);
  }
  return { rows, checked: (inventories || []).length };
}

function auditDomains({ domains, domainMetadata }, record) {
  const rows = [];
  const inUse = new Set();
  for (const [kind, entries] of Object.entries(domains)) {
    for (const [identifier, domain] of Object.entries(entries)) {
      inUse.add(domain);
      if (BARE_DOMAIN.test(String(domain))) continue;
      const row = { kind, identifier, domain, findings: [], advisories: [] };
      rows.push(row);
      // A scheme, a path or an uppercase host means the resolver builds a URL
      // that is not the one the registry appears to promise.
      record.finding(row)(BRAND_ASSET_FINDING.DOMAIN_SHAPE_INVALID, `${kind}:${identifier} maps to "${domain}"`);
    }
  }
  for (const domain of Object.keys(domainMetadata || {})) {
    if (inUse.has(domain)) continue;
    const row = { kind: "metadata", identifier: domain, domain, findings: [], advisories: [] };
    rows.push(row);
    record.finding(row)(BRAND_ASSET_FINDING.DANGLING_DOMAIN_METADATA, `${domain} is described but never mapped to`);
  }
  const counts = Object.fromEntries(Object.entries(domains).map(([kind, entries]) => [kind, Object.keys(entries).length]));
  return { rows, counts, total: Object.values(counts).reduce((sum, value) => sum + value, 0) };
}

/**
 * Audit every non-card-art graphic family.
 *
 * `officialIconWins(kind, identifier)` and the bundled asset inventory must come
 * from the real resolver and its real inputs: what is reachable, and which file
 * is actually selected, are properties of the app rather than of this file.
 */
export function buildBrandAssetIntegrityReport({
  inventories,
  loyalty,
  bundledSvgs,
  officialIcons,
  domains,
  domainMetadata,
}) {
  const findings = [];
  const advisories = [];
  const collect = (list, family) => (row) => (code, detail) => {
    const entry = { family, code, detail };
    list.push(entry);
    (list === findings ? row.findings : row.advisories).push(entry);
    return entry;
  };
  const recorder = (family) => ({ finding: collect(findings, family), advisory: collect(advisories, family) });
  const families = {
    inventories: auditInventories(inventories, recorder("inventories")),
    loyaltyLogos: auditLoyaltyLogos(loyalty, recorder("loyaltyLogos")),
    bundledSvgs: auditBundledSvgs(bundledSvgs, recorder("bundledSvgs")),
    officialIcons: auditOfficialIcons(officialIcons, recorder("officialIcons")),
    domains: auditDomains({ domains, domainMetadata }, recorder("domains")),
  };
  const rows = Object.values(families).flatMap((family) => family.rows);
  return {
    families,
    findings,
    advisories,
    findingCount: findings.length,
    advisoryCount: advisories.length,
    // One broken subject commonly raises two or three assertions; a finding
    // count read as a count of broken graphics overstates it.
    affectedSubjectCount: rows.filter((row) => row.findings.length > 0).length,
    subjectCount: rows.length,
    unverifiedCount: findings.filter((entry) => entry.code === BRAND_ASSET_FINDING.RENDER_UNVERIFIED
      || entry.code === BRAND_ASSET_FINDING.DECODE_UNVERIFIED
      || entry.code === BRAND_ASSET_FINDING.UNVERIFIABLE_ASSET_ORIGIN).length,
    integrityFullyVerified: findings.length === 0,
    notEstablishedHere: [
      "that a graphic depicts the correct brand, or the brand's current mark",
      "that its licensing permits the use this product makes of it",
      "that a remotely resolved mark loads for any user — the domain count is shape coverage only, not registrability, identity or availability",
      "that the served copies match these bytes — this reads the repository, not a CDN",
      "that unreferenced files constitute a rollback window; they are retention candidates measured here, not deployment state",
    ],
  };
}
