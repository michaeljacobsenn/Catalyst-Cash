import { pathToFileURL } from "node:url";

/** The commit's own time in milliseconds, or null when git's answer is not a usable date. */
export function commitTimeMs(committedSeconds) {
  const text = String(committedSeconds).trim();
  const ms = Number(text) * 1000;
  return /^[1-9]\d{0,11}$/.test(text) && Number.isSafeInteger(ms) && Number.isFinite(new Date(ms).getTime()) ? ms : null;
}

/**
 * A program that runs a retained commit's census as of that commit, so an exemption that has expired
 * since cannot break the replay. Only the child that runs it sees this clock. Callers compare the
 * output with its pinned hash, and the current census always keeps the actual clock.
 */
export const historicalCensusProgram = (censusFile, committedMs) => `
      const NativeDate = globalThis.Date;
      const reference = ${committedMs};
      globalThis.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [reference])); }
        static now() { return reference; }
      };
      process.argv = [process.execPath, ${JSON.stringify(censusFile)}, "--json"];
      await import(${JSON.stringify(pathToFileURL(censusFile).href)});
    `;
