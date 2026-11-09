// Readonly ORIGINAL_FROZEN_CLI_CHECK: actual ledger is read as-is; no historical substitution.
import fs from "node:fs";
import path from "node:path";
import { installReadOnlyFrozenCliPolicy } from "./readonly-frozen-cli-policy.mjs";
const frozenRoot = process.env.CC_FROZEN_CLI_ROOT, namespace = process.env.CC_FROZEN_CLI_NAMESPACE;
const manifest = process.env.CC_FROZEN_CLI_MANIFEST;
if (!frozenRoot || !namespace || !manifest || !path.isAbsolute(manifest)
  || fs.realpathSync(manifest) !== manifest || !path.basename(namespace).startsWith("current341-frozen-readonly-")
  || process.argv.length !== 4 || process.argv[1] !== path.join(frozenRoot, "scripts/option-b-current-inventory-package.mjs")
  || process.argv[2] !== "--check" || process.argv[3] !== "--manifest=" + manifest) throw new Error("readonly frozen cli: CHILD_CONTEXT_REFUSED");
installReadOnlyFrozenCliPolicy({ frozenRoot, namespace });
