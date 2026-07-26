#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";

import { runCatalogSourceAudit } from "./catalog-source-audit-lib.mjs";
import { runCatalogSourceBaselineWrite } from "./catalog-source-baseline.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function nextValue(args, index, flag, errors) {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    errors.push(flag + " requires a value");
    return { value: null, nextIndex: index };
  }
  return { value, nextIndex: index + 1 };
}

export function parseCatalogSourceAuditArgs(args) {
  const errors = [];
  let writeBaseline = false;
  let planDigest = null;
  const approvedChangeKinds = [];

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--write-baseline") {
      if (writeBaseline) errors.push("--write-baseline may be provided only once");
      writeBaseline = true;
    } else if (argument === "--approve-plan") {
      const parsed = nextValue(args, index, argument, errors);
      index = parsed.nextIndex;
      if (planDigest !== null) errors.push("--approve-plan may be provided only once");
      planDigest = parsed.value;
    } else if (argument === "--approve-change") {
      const parsed = nextValue(args, index, argument, errors);
      index = parsed.nextIndex;
      if (parsed.value) approvedChangeKinds.push(parsed.value);
    } else {
      errors.push("Unknown argument: " + argument);
    }
  }

  if (!writeBaseline && (planDigest !== null || approvedChangeKinds.length > 0)) {
    errors.push("Approval flags require --write-baseline");
  }
  const uniqueApprovals = [...new Set(approvedChangeKinds)];
  if (uniqueApprovals.length !== approvedChangeKinds.length) {
    errors.push("--approve-change values must be unique");
  }
  return {
    ok: errors.length === 0,
    errors,
    writeBaseline,
    approval: {
      planDigest,
      approvedChangeKinds: uniqueApprovals.sort((left, right) => left.localeCompare(right)),
    },
  };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const parsed = parseCatalogSourceAuditArgs(process.argv.slice(2));
  if (!parsed.ok) {
    for (const error of parsed.errors) console.error("- " + error);
    process.exitCode = 1;
  } else {
    const result = parsed.writeBaseline
      ? runCatalogSourceBaselineWrite({
          root: ROOT,
          approval: parsed.approval,
        })
      : runCatalogSourceAudit({ root: ROOT });
    if (!result.ok) process.exitCode = 1;
  }
}
