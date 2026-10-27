// Fixed lexical route for the two separately authenticated native observation domains.
import { observeK1ProductionOriginalFullInput, pauseK1ProductionOriginalFullRetention } from "./k1-production-full-observer.mjs";
import { observeK1ProductionOriginalScopedInput,
  pauseK1ProductionOriginalScopedRetention } from "./k1-production-scoped-observer.mjs";
const scoped = process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION !== undefined;
export function observeK1ProductionOriginalInput(kind, value) {
  return scoped ? observeK1ProductionOriginalScopedInput(kind, value) : observeK1ProductionOriginalFullInput(kind, value);
}
export async function pauseK1ProductionOriginalRetention() {
  if (arguments.length) throw new Error("K1_PRODUCTION_OBSERVATION_ROUTE_REFUSED");
  return scoped ? pauseK1ProductionOriginalScopedRetention() : pauseK1ProductionOriginalFullRetention();
}
