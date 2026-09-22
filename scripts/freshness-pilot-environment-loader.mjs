// Loading the pilot environment at the real execution boundary.
//
// The renewal command used to pin only the environment module's own bytes: it opened the file,
// hashed it, closed it, and then `import()`ed it by path (carried finding N-1). Two gaps followed.
// The module's dependencies — every `./` import it makes, and theirs — were never pinned at all,
// so the pinned file could be byte-exact while the code it ran was not. And the bytes hashed were
// not necessarily the bytes imported: the file was read twice, once to check and once to run.
//
// This closes both with the packaging the exact lane already qualifies rather than a new scheme.
// `captureExactInputs` proves the checkout **is** the configured snapshot: HEAD is that commit,
// no tracked file differs from its git blob, and no untracked file sits among the inputs. That
// covers the environment module and its whole dependency closure — including this loader and the
// command that called it — in one check against the commit the configuration names. The module
// must be one of those tracked files and match its own pin. After the import, the checkout is
// captured again and must be byte-identical, so a change made between check and import is
// refused before anything runs.
//
// What remains, said plainly: ES modules load by path, so a process running as the same account
// that rewrites a file between the two captures and restores it before the second is not seen.
// That account already controls the checkout, the ledger and the keys; the check is against
// drift, a wrong commit, a stray or edited file, and anyone else writing — which is what it
// refuses.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";

/** The checkout this file belongs to: the implementation the configuration's snapshot must be. */
export const CHECKOUT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot environment loader: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function capture(checkoutRoot, commit, allowGenerated) {
  try { return captureExactInputs(checkoutRoot, commit, { generated: allowGenerated }); }
  catch (error) {
    const reason = String(error?.message || error).replace(/^exact tuple: /u, "");
    return fail("PILOT_CHECKOUT_NOT_SNAPSHOT", `${reason} (the command must run from a clean checkout at ${commit})`);
  }
}

/**
 * Import the environment module the configuration pins, from a checkout proven to be exactly
 * `config.appSnapshotCommit`.
 *
 * `allowGenerated` admits the exact lane's reviewed generated selector files (the only untracked
 * inputs `captureExactInputs` ever accepts); the production command never passes it.
 * `checkoutRoot` exists so the checks can be qualified against a disposable repository; the
 * production command always uses this file's own checkout.
 */
export async function loadVerifiedEnvironmentModule(config, { checkoutRoot = CHECKOUT_ROOT, allowGenerated = false } = {}) {
  if (typeof config?.environmentModule !== "string" || !/^[a-f0-9]{64}$/u.test(config?.environmentModuleSha256 || "")) {
    fail("RENEWAL_ENVIRONMENT_MODULE_UNPINNED", "the configuration names no pinned environment module");
  }
  let root;
  try { root = fs.realpathSync(checkoutRoot); } catch { fail("PILOT_CHECKOUT_NOT_SNAPSHOT", "the checkout is unreadable"); }
  const before = capture(root, config.appSnapshotCommit, allowGenerated);
  const relative = path.relative(root, config.environmentModule);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || path.join(root, relative) !== config.environmentModule) {
    fail("RENEWAL_ENVIRONMENT_MODULE_UNPINNED", "the environment module is not a file of the verified checkout");
  }
  const tracked = before.files[relative.split(path.sep).join("/")];
  if (!tracked || tracked.sha256 !== config.environmentModuleSha256) {
    fail("RENEWAL_ENVIRONMENT_MODULE_UNPINNED", "the environment module is not the tracked file the configuration pins");
  }
  // The file itself: a regular, owned, single-link file nobody else can write — the check the
  // command always made, kept because a tracked file can still carry loose permissions.
  const fd = fs.openSync(config.environmentModule, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o022) !== 0
      || sha256(fs.readFileSync(fd)) !== config.environmentModuleSha256) fail("RENEWAL_ENVIRONMENT_MODULE_UNPINNED");
  } finally { fs.closeSync(fd); }
  const module = await import(pathToFileURL(config.environmentModule).href);
  let after;
  try { after = capture(root, config.appSnapshotCommit, allowGenerated); }
  catch (error) { fail("PILOT_CHECKOUT_CHANGED_DURING_LOAD", String(error?.message || error).replace(/^pilot environment loader: /u, "")); }
  if (after.digest !== before.digest) fail("PILOT_CHECKOUT_CHANGED_DURING_LOAD", "the checkout changed between verification and import");
  return Object.freeze({ module, checkout: Object.freeze({ root, commit: before.commit, tree: before.tree, digest: before.digest }) });
}
