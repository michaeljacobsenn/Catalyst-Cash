// Preload that puts one existing acquisition CLI under the cumulative grant
// ledger without changing the CLI.
//
// `node --import ./scripts/acquisition-grant-preload.mjs <script> ...` wraps the
// process's outbound HTTPS before the script's first line runs, so every hop it
// makes — including redirects it follows internally and retries it performs — is
// counted once against the grant, and a request that would cross the ceiling
// throws before its socket opens.

import { installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";

installAcquisitionAccounting({
  campaign: process.env.CC_ACQUISITION_CAMPAIGN || "preloaded-cli",
});
