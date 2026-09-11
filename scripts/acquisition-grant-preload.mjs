// Preload that puts one existing acquisition CLI under the cumulative grant
// ledger without changing the CLI.
//
// `node --import ./scripts/acquisition-grant-preload.mjs <script> ...` wraps the
// process's outbound HTTP entry points before the script's first line runs, so
// each request the script issues — retries included — is counted once against
// the grant, and a request that would cross the ceiling throws before its socket
// opens.
//
// Redirects are counted only when the script follows them itself, a hop at a
// time. A redirect `fetch` would follow internally is invisible to any wrapper,
// which is why the ledger refuses that mode outright rather than miscounting it.

import { installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";

installAcquisitionAccounting({
  campaign: process.env.CC_ACQUISITION_CAMPAIGN || "preloaded-cli",
});
