// Whether the card-art the catalog advertises is actually there, is actually
// what it claims to be, and is present everywhere the resolver will ask for it.
//
// Card art is a hashed, immutable asset: the content hash lives in the file
// name, so a changed image is a changed path. That makes three questions
// answerable without a network and without trusting the build:
//
//  1. Identity — do the bytes hash to the value in the name they are served
//     under?
//  2. Integrity — does the file decode, and do its real dimensions match the
//     aspect the catalog publishes?
//  3. Delivery — is every file present in every destination that will actually
//     request it?
//
// Required placements are derived from what src/modules/cardArt/index.ts does,
// not from an assumption that every destination needs every file. A bundled
// entry resolves to a single local `src` with no `srcSet`, so a local retina
// file is never requested and its absence is not a delivery failure.
//
// What this deliberately does not establish: that the image depicts the correct
// card product, that its visual quality was reviewed, or that its source was
// approved. Byte and name parity are identity, not editorial review, and those
// obligations are reported as outstanding rather than granted from a hash.
//
// Pure model with injected IO, so the checks are testable without a repository
// and the CLI is the only part that touches disk.

export const CARD_ART_PATH_PREFIX = "/img/card-art/";
// sha256 truncated to 12 hex characters, as scripts/card-art/build.mjs writes it.
const HASHED_NAME = /^(?<slug>[a-z0-9-]+)\.(?<hash>[0-9a-f]{12})(?<retina>@2x)?\.webp$/;

export const ASSET_KIND = Object.freeze({ STANDARD: "standard", RETINA: "retina" });

export const CARD_ART_FINDING = Object.freeze({
  PATH_SHAPE: "PATH_SHAPE",
  SLUG_MISMATCH: "SLUG_MISMATCH",
  MISSING_FILE: "MISSING_FILE",
  IDENTITY_MISMATCH: "IDENTITY_MISMATCH",
  UNDECODABLE: "UNDECODABLE",
  DECODE_UNVERIFIED: "DECODE_UNVERIFIED",
  DIMENSIONS_DISAGREE: "DIMENSIONS_DISAGREE",
  RETINA_NOT_LARGER: "RETINA_NOT_LARGER",
  RETINA_REUSES_STANDARD_IDENTITY: "RETINA_REUSES_STANDARD_IDENTITY",
  MIRROR_DISAGREES: "MIRROR_DISAGREES",
});

// Corruption and "nothing here could check" are different facts and are
// reported separately, but neither one supports a claim of verified integrity.
export const BLOCKS_VERIFIED_INTEGRITY = Object.freeze([
  CARD_ART_FINDING.UNDECODABLE,
  CARD_ART_FINDING.DECODE_UNVERIFIED,
]);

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
 * Check one advertised file at every destination that will request it.
 *
 * `readAsset(destination, fileName)` returns `{ hash, decode, width, height }`
 * or null when the file is absent. `decode` is "DECODED" | "CORRUPT" |
 * "UNVERIFIED". Every destination is examined, not just the first: a file that
 * decodes where it is served says nothing about the copy that ships.
 */
function checkAsset({ key, servedPath, kind, destinations, readAsset, entrySlug, aspect }) {
  const findings = [];
  const parsed = parseHashedName(servedPath);
  if (!parsed) {
    findings.push(finding(CARD_ART_FINDING.PATH_SHAPE,
      `${key}: ${JSON.stringify(servedPath)} is not a hashed card-art path`));
    return { findings, observations: [], parsed: null };
  }
  if (parsed.slug !== entrySlug) {
    findings.push(finding(CARD_ART_FINDING.SLUG_MISMATCH,
      `${key}: ${parsed.name} does not belong to slug ${entrySlug}`));
  }
  const expectRetina = kind === ASSET_KIND.RETINA;
  if (expectRetina !== parsed.retina) {
    findings.push(finding(CARD_ART_FINDING.PATH_SHAPE,
      `${key}: ${parsed.name} ${parsed.retina ? "is" : "is not"} a @2x name but was advertised as`
      + ` the ${expectRetina ? "retina" : "standard"} file`));
  }

  const observations = [];
  for (const destination of destinations) {
    const asset = readAsset(destination, parsed.name);
    if (!asset) {
      findings.push(finding(CARD_ART_FINDING.MISSING_FILE,
        `${key}: ${parsed.name} is absent from ${destination}`));
      continue;
    }
    observations.push({ destination, ...asset });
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
    } else if (asset.decode !== "DECODED") {
      // Not corruption, but not verification either. A decoder-unavailable
      // environment must not be able to certify integrity it never checked.
      findings.push(finding(CARD_ART_FINDING.DECODE_UNVERIFIED,
        `${key}: ${destination}/${parsed.name} was not decoded (${asset.decode})`));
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
  return { findings, observations, parsed };
}

/**
 * Verify every advertised card-art asset.
 *
 * `requiredDestinations(entry, kind)` names the destinations that will actually
 * request that file, derived from resolver behaviour. Returning an empty list
 * means nothing requests it there, which is not the same as it being missing.
 */
export function buildCardArtIntegrityReport({
  entries,
  requiredDestinations,
  readAsset,
  mirrorEntries = null,
}) {
  const rows = [];
  const findings = [];
  for (const [key, entry] of Object.entries(entries).sort(([left], [right]) => left.localeCompare(right))) {
    const standard = checkAsset({
      key,
      servedPath: entry.path,
      kind: ASSET_KIND.STANDARD,
      destinations: requiredDestinations(entry, ASSET_KIND.STANDARD),
      readAsset,
      entrySlug: entry.slug,
      aspect: entry.aspect,
    });
    const retinaDestinations = entry.retinaPath ? requiredDestinations(entry, ASSET_KIND.RETINA) : [];
    const retina = entry.retinaPath
      ? checkAsset({
        key,
        servedPath: entry.retinaPath,
        kind: ASSET_KIND.RETINA,
        destinations: retinaDestinations,
        readAsset,
        entrySlug: entry.slug,
        aspect: entry.aspect,
      })
      : { findings: [], observations: [], parsed: null };

    const rowFindings = [...standard.findings, ...retina.findings];
    // Only meaningful where something actually requests the retina file.
    if (retinaDestinations.length > 0 && standard.parsed && retina.parsed) {
      if (standard.parsed.hash === retina.parsed.hash) {
        // A retina file with the standard file's content hash is the same image
        // advertised twice. The client is told a higher-resolution asset exists
        // and is served the standard one.
        rowFindings.push(finding(CARD_ART_FINDING.RETINA_REUSES_STANDARD_IDENTITY,
          `${key}: retina path reuses the standard content hash ${standard.parsed.hash}`));
      }
      const standardEdge = longestEdge(standard.observations);
      const retinaEdge = longestEdge(retina.observations);
      if (standardEdge && retinaEdge && retinaEdge <= standardEdge) {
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
      standard: standard.parsed?.name ?? null,
      retina: retina.parsed?.name ?? null,
      placements: [...standard.observations, ...retina.observations]
        .map(({ destination, decode, width, height }) => ({ destination, decode, width, height })),
      findings: rowFindings,
      ok: rowFindings.length === 0,
    });
  }

  const byCode = {};
  for (const entry of findings) byCode[entry.code] = (byCode[entry.code] || 0) + 1;
  const blocking = new Set(BLOCKS_VERIFIED_INTEGRITY);
  return {
    schemaVersion: 2,
    type: "card-art-integrity-report",
    entryCount: rows.length,
    okCount: rows.filter((row) => row.ok).length,
    // Findings overlap: one broken entry commonly raises two or three. The
    // entry count is what "how many images are wrong" means.
    affectedEntryCount: rows.filter((row) => !row.ok).length,
    findingCount: findings.length,
    findingsByCode: byCode,
    decodeUnverifiedEntryCount: rows.filter((row) =>
      row.findings.some((item) => item.code === CARD_ART_FINDING.DECODE_UNVERIFIED)).length,
    // A complete integrity pass requires successful decoding everywhere it is
    // required. Anything unchecked leaves integrity unverified, not verified.
    integrityFullyVerified: findings.every((item) => !blocking.has(item.code)) && findings.length === 0,
    // Established elsewhere or not at all. Named so a green report cannot be
    // read as covering them.
    notEstablishedHere: [
      "the image depicts the correct card product",
      "visual quality review",
      "source approval and its currency",
      "production rollback availability at the CDN",
    ],
    rows,
  };
}

function longestEdge(observations) {
  const decoded = observations.filter((entry) => entry.decode === "DECODED" && entry.width && entry.height);
  if (decoded.length === 0) return null;
  return Math.max(...decoded.map((entry) => Math.max(entry.width, entry.height)));
}

/**
 * Files present in a destination that no current entry advertises.
 *
 * These are retained on purpose: an installed client still referencing an older
 * hashed path must keep resolving it. Reported so the local rollback window is
 * visible, and never proposed for deletion — removing one is a release failure,
 * not cleanup. An empty list means nothing is retained *locally*; it is not
 * evidence about what the CDN still serves.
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
