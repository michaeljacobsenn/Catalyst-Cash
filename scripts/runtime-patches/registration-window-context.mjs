// Identity carrier only. Authority and response books remain in the original issuer.
import { AsyncLocalStorage } from "node:async_hooks";
const context = new AsyncLocalStorage();
export const currentRegistrationIdentity = () => context.getStore() || null;
export const withRegistrationIdentity = (identity, run) => context.run(identity, run);
