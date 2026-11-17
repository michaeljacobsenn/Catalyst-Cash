// The fixed package entry installs diagnostics to completion before loading the native run entry.
import { installK1ProductionOriginalScopedProbe } from "./k1-production-scoped-observer.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyExactInputs } from "./freshness-exact-tuple.mjs";
const probe = await installK1ProductionOriginalScopedProbe();
const consumer = process.env.CATALYST_K1_SCOPED_ACCOUNTING_PRELOAD;
const refuse = () => { throw new Error("ORIGINAL_SCOPED_ACCOUNTING_BRIDGE_REFUSED"); };
const relative = "scripts/freshness-scoped-accounting-preload.mjs";
if (typeof consumer !== "string" || !path.isAbsolute(consumer)
  || fs.realpathSync(consumer) !== consumer || !consumer.endsWith(path.sep + relative)) refuse();
const implementationRoot = path.dirname(path.dirname(consumer));
const runtimeRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tuple = JSON.parse(fs.readFileSync(path.join(runtimeRoot, "lib/local-maintenance-inputs.json")));
verifyExactInputs(implementationRoot, tuple.implementation, { generated: true });
const sha256 = crypto.createHash("sha256").update(fs.readFileSync(consumer)).digest("hex");
if (tuple.implementation.files[relative]?.sha256 !== sha256) refuse();
const { default: installation } = await import(pathToFileURL(consumer).href);
probe.bindAccounting(installation);
