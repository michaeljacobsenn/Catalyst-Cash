// Imported only after the sealed native bridge verifies this exact implementation tuple.
import { createProspectiveScopedCapture } from "./acquisition-grant-ledger.mjs";
const encoded = process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION;
if (!process.connected || typeof encoded !== "string" || Buffer.byteLength(encoded) > 4096)
  throw new Error("ORIGINAL_SCOPED_ACCOUNTING_PRELOAD_REFUSED");
const installation = await createProspectiveScopedCapture({ request: JSON.parse(encoded) });
export default installation;
