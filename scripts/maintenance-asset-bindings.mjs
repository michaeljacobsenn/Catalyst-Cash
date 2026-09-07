// Bind each maintained asset unit to the file it actually selects, and measure
// that file.
//
// The asset assertions were blocked on one missing thing: nothing connected a
// surface's roster to the bytes on disk. The census already answers it — every
// asset coverage unit carries the origin path it was derived from and the hash
// of what was there when the census was chained — so the binding is a lookup,
// not an inference. What was missing was doing it per unit and refusing where
// it does not resolve.
//
// Per unit is the point. `card-art:integrity` already decodes these files and
// reports a clean run, and a clean audit is not proof about any particular
// maintained unit: it checks the destinations a resolver advertises, which is a
// different set arrived at a different way. A maintenance proof has to say that
// *this* unit resolved to *this* file and that *these* bytes were measured.
//
// Everything that does not resolve stays visible rather than being dropped from
// the denominator: a unit with no origin, two units claiming one file, a roster
// that disagrees with the census's own count, an empty set, an extension this
// does not know how to classify, or a decoder that is not installed. None of
// those are passes, and none of them are silently excluded.
//
// What this cannot say: whether the image depicts the right product, whether
// anyone approved its source, and what any destination actually serves. Those
// are separate assertions with separate owners, and they stay blocked.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ASSET_ROLE = "ASSET";
// Formats whose pixel dimensions are a measurable property of the file.
export const RASTER_EXTENSIONS = Object.freeze([".webp", ".png", ".jpg", ".jpeg", ".avif", ".gif"]);
// Resolution-independent: it has no pixel dimensions to measure, which is a
// classification, not a pass and not a failure.
export const VECTOR_EXTENSIONS = Object.freeze([".svg"]);

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/** How a file's dimensions may be established, or why they may not. */
export function classifyAssetFile(relativePath) {
  const extension = path.extname(String(relativePath)).toLowerCase();
  if (RASTER_EXTENSIONS.includes(extension)) return { kind: "RASTER", extension };
  if (VECTOR_EXTENSIONS.includes(extension)) return { kind: "VECTOR", extension };
  return { kind: "UNCLASSIFIED", extension };
}

/**
 * The default decoder: Sharp's header read, which is what the existing card-art
 * audit uses.
 *
 * Returned as a capability rather than called directly, so an environment
 * without it produces an unresolved state instead of a silent pass.
 */
export async function defaultRasterDecoder() {
  try {
    const { default: sharp } = await import("sharp");
    return {
      available: true,
      name: "sharp",
      async measure(absolutePath) {
        const metadata = await sharp(absolutePath).metadata();
        return { width: metadata.width ?? null, height: metadata.height ?? null };
      },
    };
  } catch (error) {
    return { available: false, name: "sharp", reason: error?.message || String(error), measure: null };
  }
}

/**
 * Resolve a surface's asset units to files and measure them.
 *
 * `inventory` is the census's own account of the roster. Comparing the units
 * handed over against its count and its id list is what makes "the roster is
 * complete" a checked statement rather than an assumption about the caller.
 */
export async function bindAssetUnits({
  root,
  surfaceUnits = [],
  inventory = null,
  decoder = null,
  measureDimensions = true,
} = {}) {
  const problems = [];
  const rosterProblems = [];
  const suppliedIds = new Set(surfaceUnits.map((unit) => unit.id));
  if (suppliedIds.size !== surfaceUnits.length) rosterProblems.push("supplied census unit ids are duplicated");
  if (inventory) {
    if (!Number.isInteger(inventory.coverageUnitCount) || !Array.isArray(inventory.coverageUnitIds)) {
      rosterProblems.push("census inventory lacks an explicit count or unit id roster");
    }
    if (Number.isInteger(inventory.coverageUnitCount) && inventory.coverageUnitCount !== surfaceUnits.length) {
      rosterProblems.push(`the census counts ${inventory.coverageUnitCount} coverage unit(s) and`
        + ` ${surfaceUnits.length} were supplied`);
    }
    if (Array.isArray(inventory.coverageUnitIds)) {
      const known = new Set(inventory.coverageUnitIds);
      if (known.size !== inventory.coverageUnitIds.length) rosterProblems.push("census inventory ids are duplicated");
      if ([...known].some((id) => !suppliedIds.has(id))) rosterProblems.push("supplied units omit census roster ids");
      const unknown = surfaceUnits.filter((unit) => !known.has(unit.id));
      if (unknown.length > 0) {
        rosterProblems.push(`${unknown.length} supplied unit(s) are not in the census roster`);
      }
      if (known.size !== surfaceUnits.length) {
        rosterProblems.push(`the census roster lists ${known.size} unit id(s) for ${surfaceUnits.length} unit(s)`);
      }
    }
  } else {
    rosterProblems.push("no census inventory was supplied, so roster completeness is unknown");
  }

  const assetUnits = surfaceUnits.filter((unit) => unit.declaredRole === ASSET_ROLE);
  const byOrigin = new Map();
  const units = [];
  for (const unit of assetUnits) {
    const record = {
      unitId: unit.id,
      origin: typeof unit.origin === "string" ? unit.origin : null,
      declaredHash: typeof unit.valueHash === "string" ? unit.valueHash : null,
      present: false,
      measuredHash: null,
      byteLength: null,
      kind: null,
      dimensions: null,
      // Whether this unit resolves to one readable file of a known format.
      bindingProblems: [],
      // Whether that file's pixel dimensions could be measured.
      dimensionProblems: [],
    };
    if (!record.origin) {
      record.bindingProblems.push("the unit names no origin file");
      units.push(record);
      continue;
    }
    // A `#fragment` names a region inside a file, which is not a whole-file
    // asset binding. Guessing which bytes were meant is exactly the ambiguity
    // this is supposed to refuse.
    if (record.origin.includes("#")) {
      record.bindingProblems.push(`the origin ${record.origin} names a region, not a file`);
      units.push(record);
      continue;
    }
    if (byOrigin.has(record.origin)) {
      record.bindingProblems.push(`${record.origin} is also bound by ${byOrigin.get(record.origin)}`);
    } else {
      byOrigin.set(record.origin, unit.id);
    }
    const absolute = path.join(root, record.origin);
    let bytes = null;
    try {
      const stat = fs.statSync(absolute);
      if (!stat.isFile()) record.bindingProblems.push(`${record.origin} is not a regular file`);
      else {
        bytes = fs.readFileSync(absolute);
        record.present = true;
        record.byteLength = bytes.length;
      }
    } catch (error) {
      record.bindingProblems.push(`${record.origin} could not be read (${error.code || error.message})`);
    }
    if (bytes) {
      record.measuredHash = sha256(bytes);
      if (!record.declaredHash) record.bindingProblems.push("the unit carries no declared byte hash to compare against");
      const classification = classifyAssetFile(record.origin);
      record.kind = classification.kind;
      if (classification.kind === "UNCLASSIFIED") {
        record.bindingProblems.push(`${classification.extension || "no extension"} is not a format this binding classifies`);
      }
    }
    units.push(record);
  }

  // Decoding is attempted only where a dimension is a property of the file, and
  // only when a decoder exists. No decoder is an unresolved state.
  let decoderUsed = decoder;
  const rasters = units.filter((unit) => unit.kind === "RASTER");
  if (measureDimensions && rasters.length > 0) {
    decoderUsed = decoderUsed ?? await defaultRasterDecoder();
    if (!decoderUsed.available) {
      problems.push(`raster dimensions are unresolved: the ${decoderUsed.name} decoder is unavailable`
        + `${decoderUsed.reason ? ` (${decoderUsed.reason})` : ""}`);
    } else {
      for (const unit of rasters) {
        try {
          const measured = await decoderUsed.measure(path.join(root, unit.origin));
          if (!Number.isInteger(measured?.width) || !Number.isInteger(measured?.height)
            || measured.width <= 0 || measured.height <= 0) {
            unit.dimensionProblems.push(`${unit.origin} decoded without usable dimensions`);
          } else {
            unit.dimensions = { width: measured.width, height: measured.height };
          }
        } catch (error) {
          unit.dimensionProblems.push(`${unit.origin} could not be decoded (${error?.message || error})`);
        }
      }
    }
  }

  const missing = units.filter((unit) => !unit.present);
  const hashMismatches = units.filter((unit) =>
    unit.present && unit.declaredHash && unit.measuredHash !== unit.declaredHash);
  const undecoded = units.filter((unit) => unit.kind === "RASTER" && unit.dimensions === null);
  return {
    units,
    assetUnitCount: assetUnits.length,
    boundCount: units.filter((unit) => unit.present && unit.bindingProblems.length === 0).length,
    rasterCount: rasters.length,
    vectorCount: units.filter((unit) => unit.kind === "VECTOR").length,
    missing,
    hashMismatches,
    undecoded,
    // A binding is only a per-unit statement if every unit resolved.
    fullyBound: units.every((unit) => unit.present && unit.bindingProblems.length === 0),
    // Anything that stops this being a per-unit statement about every unit.
    rosterProblems,
    problems,
    decoder: decoderUsed ? { name: decoderUsed.name, available: decoderUsed.available } : null,
    // An empty set is not a vacuous pass. A surface classified ASSET with no
    // asset units has a roster problem, not a clean bill.
    empty: assetUnits.length === 0,
  };
}

/** Units whose mapping to a file did not resolve, with the reason. */
export function unresolvedBindings(binding) {
  return binding.units
    .filter((unit) => unit.bindingProblems.length > 0)
    .map((unit) => `${unit.unitId}: ${unit.bindingProblems.join("; ")}`)
    .sort();
}

/** Rasters whose dimensions could not be measured, with the reason. */
export function unmeasuredRasters(binding) {
  return binding.units
    .filter((unit) => unit.kind === "RASTER" && unit.dimensionProblems.length > 0)
    .map((unit) => `${unit.unitId}: ${unit.dimensionProblems.join("; ")}`)
    .sort();
}
