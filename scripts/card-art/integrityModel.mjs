// Whether the card-art the catalog advertises is actually there, is actually
// what it claims to be, and is present everywhere it has to be.
//
// Card art is a hashed, immutable asset: the content hash lives in the file
// name, so a changed image is a changed path. That makes three questions
// answerable without a network and without trusting the build:
//
//  1. Identity — do the bytes hash to the value in the name it is served under?
//  2. Integrity — does the file decode, and do its real dimensions match the
//     aspect the catalog publishes for it?
//  3. Delivery — is every advertised file present in every destination that
//     has to serve it?
//
// Pure model with injected IO, so the checks are testable without a repository
// and the CLI is the only part that touches disk.

export const CARD_ART_PATH_PREFIX = "/img/card-art/";
// sha256 truncated to 12 hex characters, as scripts/card-art/build.mjs writes it.
const HASHED_NAME = /^(?<slug>[a-z0-9-]+)\.(?<hash>[0-9a-f]{12})(?<retina>@2x)?\.webp$/;

export const CARD_ART_FINDING = Object.freeze({
  PATH_SHAPE: "PATH_SHAPE",
  SLUG_MISMATCH: "SLUG_MISMATCH",
  MISSING_FILE: "MISSING_FILE",
  IDENTITY_MISMATCH: "IDENTITY_MISMATCH",
  UNDECODABLE: "UNDECODABLE",
  DIMENSIONS_DISAGREE: "DIMENSIONS_DISAGREE",
  RETINA_NOT_LARGER: "RETINA_NOT_LARGER",
  RETINA_REUSES_STANDARD_IDENTITY: "RETINA_REUSES_STANDARD_IDENTITY",
  MIRROR_DISAGREES: "MIRROR_DISAGREES",
});

function parseHashedName(servedPath) {
  if (typeof servedPath !== "string" || !servedPath.startsWith(CARD_ART_PATH_PREFIX)) return null;
  const name = servedPath.slice(CARD_ART_PATH_PREFIX.length);
  const match = HASHED_NAME.exec(name);
  if (!match) return null;
  return { name, slug: match.groups.slug, hash: match.groups.hash, retina: Boolean(match.groups.retina) };
}

function finding(code, detail) {
  return { code, detail };
}

/**
 * How far a delivered file's aspect may sit from the published one.
 *
 * The catalog publishes the aspect of the *source* image; the delivered file is
 * a resize to a fixed long edge, so its short edge is rounded to a whole pixel.
 * A fixed tolerance is the wrong model for that: the error it introduces is
 * `aspect / shortEdge`, which is ten times larger for a thumbnail than for a
 * full-size asset. One pixel of short edge, plus the half-thousandth each side
 * rounds away when written to three decimals.
 */
function aspectTolerance(actual, width, height) {
  return actual / Math.min(width, height) + 0.001;
}

/**
 * Check one advertised file across every destination that must serve it.
 *
 * `readAsset(destination, fileName)` returns `{ hash, decode, width, height }`
 * or null when the file is absent. `decode` is "DECODED" | "CORRUPT" |
 * "UNVERIFIED" — an environment without an image decoder reports UNVERIFIED
 * rather than passing, for the same reason the runtime cache does.
 */
function checkAsset({ key, servedPath, expectRetina, destinations, readAsset, entrySlug, aspect }) {
  const findings = [];
  const parsed = parseHashedName(servedPath);
  if (!parsed) {
    findings.push(finding(CARD_ART_FINDING.PATH_SHAPE,
      `${key}: ${JSON.stringify(servedPath)} is not a hashed card-art path`));
    return { findings, observed: null, parsed: null };
  }
  if (parsed.slug !== entrySlug) {
    findings.push(finding(CARD_ART_FINDING.SLUG_MISMATCH,
      `${key}: ${parsed.name} does not belong to slug ${entrySlug}`));
  }
  if (expectRetina !== parsed.retina) {
    findings.push(finding(CARD_ART_FINDING.PATH_SHAPE,
      `${key}: ${parsed.name} ${parsed.retina ? "is" : "is not"} a @2x name but was advertised as`
      + ` the ${expectRetina ? "retina" : "standard"} file`));
  }

  let observed = null;
  for (const destination of destinations) {
    const asset = readAsset(destination, parsed.name);
    if (!asset) {
      findings.push(finding(CARD_ART_FINDING.MISSING_FILE,
        `${key}: ${parsed.name} is absent from ${destination}`));
      continue;
    }
    observed = observed || asset;
    // The name is the claim; the bytes are the evidence. A file served under a
    // hash it does not have is a different image wearing the right name, and
    // every cache downstream will treat it as immutable.
    if (asset.hash !== parsed.hash) {
      findings.push(finding(CARD_ART_FINDING.IDENTITY_MISMATCH,
        `${key}: ${destination}/${parsed.name} hashes to ${asset.hash}`));
    }
    if (asset.decode === "CORRUPT") {
      findings.push(finding(CARD_ART_FINDING.UNDECODABLE,
        `${key}: ${destination}/${parsed.name} did not decode`));
    }
    if (asset.decode !== "CORRUPT" && Number.isFinite(aspect) && asset.width && asset.height) {
      const actual = Number((asset.width / asset.height).toFixed(3));
      if (Math.abs(actual - aspect) > aspectTolerance(actual, asset.width, asset.height)) {
        findings.push(finding(CARD_ART_FINDING.DIMENSIONS_DISAGREE,
          `${key}: ${parsed.name} is ${asset.width}x${asset.height} (aspect ${actual}),`
          + ` catalog publishes ${aspect}`));
      }
    }
  }
  return { findings, observed, parsed };
}

/**
 * Verify every advertised card-art asset.
 *
 * `entries` is the catalog's CARD_ART map. `destinationsFor(entry)` names the
 * delivery destinations that entry must be present in; a bundled asset ships
 * with the app as well as being served.
 */
export function buildCardArtIntegrityReport({
  entries,
  destinationsFor,
  readAsset,
  mirrorEntries = null,
}) {
  const rows = [];
  const findings = [];
  for (const [key, entry] of Object.entries(entries).sort(([left], [right]) => left.localeCompare(right))) {
    const destinations = destinationsFor(entry);
    const standard = checkAsset({
      key,
      servedPath: entry.path,
      expectRetina: false,
      destinations,
      readAsset,
      entrySlug: entry.slug,
      aspect: entry.aspect,
    });
    const retina = entry.retinaPath
      ? checkAsset({
        key,
        servedPath: entry.retinaPath,
        expectRetina: true,
        destinations,
        readAsset,
        entrySlug: entry.slug,
        aspect: entry.aspect,
      })
      : { findings: [], observed: null, parsed: null };

    const rowFindings = [...standard.findings, ...retina.findings];
    if (standard.parsed && retina.parsed && standard.parsed.hash === retina.parsed.hash) {
      // A retina file with the standard file's content hash is either the same
      // image advertised twice or a name that never described its bytes.
      // Either way the client is told a higher-resolution asset exists.
      rowFindings.push(finding(CARD_ART_FINDING.RETINA_REUSES_STANDARD_IDENTITY,
        `${key}: retina path reuses the standard content hash ${standard.parsed.hash}`));
    }
    if (standard.observed && retina.observed
      && standard.observed.decode === "DECODED" && retina.observed.decode === "DECODED") {
      const standardEdge = Math.max(standard.observed.width, standard.observed.height);
      const retinaEdge = Math.max(retina.observed.width, retina.observed.height);
      if (retinaEdge <= standardEdge) {
        rowFindings.push(finding(CARD_ART_FINDING.RETINA_NOT_LARGER,
          `${key}: retina long edge ${retinaEdge} is not larger than standard ${standardEdge}`));
      }
    }
    if (mirrorEntries) {
      const mirrored = mirrorEntries[key];
      if (JSON.stringify(mirrored ?? null) !== JSON.stringify(entry)) {
        rowFindings.push(finding(CARD_ART_FINDING.MIRROR_DISAGREES,
          `${key}: the mirrored catalog entry differs from the canonical one`));
      }
    }

    findings.push(...rowFindings);
    rows.push({
      key,
      slug: entry.slug,
      bundled: Boolean(entry.bundled),
      destinations,
      standard: standard.parsed?.name ?? null,
      retina: retina.parsed?.name ?? null,
      observed: {
        standard: standard.observed
          ? { decode: standard.observed.decode, width: standard.observed.width, height: standard.observed.height }
          : null,
        retina: retina.observed
          ? { decode: retina.observed.decode, width: retina.observed.width, height: retina.observed.height }
          : null,
      },
      findings: rowFindings,
      ok: rowFindings.length === 0,
    });
  }

  const byCode = {};
  for (const entry of findings) byCode[entry.code] = (byCode[entry.code] || 0) + 1;
  const unverifiedDecodes = rows.filter((row) =>
    row.observed.standard?.decode === "UNVERIFIED" || row.observed.retina?.decode === "UNVERIFIED").length;
  return {
    schemaVersion: 1,
    type: "card-art-integrity-report",
    entryCount: rows.length,
    okCount: rows.filter((row) => row.ok).length,
    findingCount: findings.length,
    findingsByCode: byCode,
    // Reported, never asserted as a pass: an environment with no image decoder
    // establishes presence and identity but not decodability or dimensions.
    unverifiedDecodeCount: unverifiedDecodes,
    rows,
  };
}

/**
 * Files present in a destination that no current entry advertises.
 *
 * These are retained on purpose: an installed client still referencing an older
 * hashed path must keep resolving it. Reported so the rollback window is
 * visible, and never proposed for deletion — removing one is a release failure,
 * not cleanup.
 */
export function retainedCardArtFiles(entries, presentFileNames) {
  const advertised = new Set();
  for (const entry of Object.values(entries)) {
    for (const served of [entry.path, entry.retinaPath]) {
      const parsed = parseHashedName(served);
      if (parsed) advertised.add(parsed.name);
    }
  }
  return presentFileNames.filter((name) => !advertised.has(name)).sort();
}
