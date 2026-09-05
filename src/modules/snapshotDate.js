import { localIsoDate } from "./dateHelpers.js";

// The snapshot a caller supplied, else the one the strategy was computed from,
// else today. The order matters: a stale computed strategy must never win over a
// date the user just entered, and the final fallback is the local calendar day
// rather than a UTC slice, which would roll over early for western timezones.
export function resolveSnapshotDate(financialState = {}) {
  return financialState?.current?.form?.date
    || financialState?.computedStrategy?.snapshotDate
    || localIsoDate();
}
