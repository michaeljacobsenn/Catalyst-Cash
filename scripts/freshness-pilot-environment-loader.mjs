// Loading the pilot environment at the real execution boundary.
//
// The renewal command used to pin only the environment module's own bytes: it opened the file,
// hashed it, closed it, and then `import()`ed it by path (carried finding N-1). Two gaps followed.
// The module's dependencies — every `./` import it makes, and theirs — were never pinned at all,
// so the pinned file could be byte-exact while the code it ran was not. And the bytes hashed were
// not necessarily the bytes imported: the file was read twice, once to check and once to run.
//
// This narrows both with the packaging the exact lane already qualifies rather than a new
// scheme. `captureExactInputs` proves the checkout **is** the configured snapshot: HEAD is that
// commit, no tracked file differs from its git blob, and no untracked file sits among the
// inputs. That covers every repository file the environment module can import, statically or
// lazily, as it stood at verification. The installed `node_modules` tree is gitignored, so it is
// checked separately: npm's record of what it installed (`node_modules/.package-lock.json`) must
// agree, entry for entry, with the tracked lockfile, and the packages the pilot path imports
// (`jsdom`, `typescript`) must carry the locked version. The module must be one of the tracked
// files and match its own pin. After the import the checkout and the installed record are
// captured again and must be unchanged.
//
// What remains, said plainly (review F2): ES modules load by path, and this check is a moment,
// not a seal. (a) The command, this loader, the renewal module and the tuple verifier are loaded
// before the first capture, so for them the window is everything before it. (b) Modules imported
// lazily after the second capture load whatever is on disk then. (c) Inside an installed package
// only the version is checked, not every file. A process running as the account that owns the
// checkout can use any of these windows; that account already controls the checkout, the ledger
// and the keys. The check is against drift — a wrong commit, a stray or edited file, a drifted
// install — and against anyone else writing.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";

/** The checkout this file belongs to: the configured implementation must match it. */
export const CHECKOUT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot environment loader: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/** The pilot path's third-party imports, whose installed versions must be the locked ones. */
export const PILOT_PATH_PACKAGES = Object.freeze(["jsdom", "typescript"]);

/** The installed tree agrees with the tracked lockfile. Returns a digest of npm's installed record. */
export function verifyInstalledDependencies(root) {
  const read = (file) => {
    try { return fs.readFileSync(path.join(root, file)); }
    catch { return fail("PILOT_DEPENDENCIES_NOT_LOCKED", `${file} is unreadable`); }
  };
  let locked, installedBytes, installed;
  try {
    locked = JSON.parse(read("package-lock.json")).packages;
    installedBytes = read("node_modules/.package-lock.json");
    installed = JSON.parse(installedBytes).packages;
  } catch (error) {
    if (error?.code === "PILOT_DEPENDENCIES_NOT_LOCKED") throw error;
    return fail("PILOT_DEPENDENCIES_NOT_LOCKED", "a lockfile is not JSON");
  }
  if (!locked || !installed) fail("PILOT_DEPENDENCIES_NOT_LOCKED", "a lockfile has no packages");
  for (const [name, entry] of Object.entries(installed)) {
    const expected = locked[name];
    if (!expected || expected.version !== entry.version || expected.integrity !== entry.integrity) {
      fail("PILOT_DEPENDENCIES_NOT_LOCKED", `${name} is installed but is not the locked package`);
    }
  }
  for (const [name, entry] of Object.entries(locked)) {
    if (name && !entry.optional && !installed[name]) fail("PILOT_DEPENDENCIES_NOT_LOCKED", `${name} is locked but not installed`);
  }
  for (const name of PILOT_PATH_PACKAGES) {
    let version = null;
    try { version = JSON.parse(read(`node_modules/${name}/package.json`)).version; } catch { version = null; }
    if (version !== locked[`node_modules/${name}`]?.version) fail("PILOT_DEPENDENCIES_NOT_LOCKED", `${name} is not the locked version`);
  }
  return sha256(installedBytes);
}

function capture(checkoutRoot, commit, allowGenerated) {
  try { return captureExactInputs(checkoutRoot, commit, { generated: allowGenerated }); }
  catch (error) {
    const reason = String(error?.message || error).replace(/^exact tuple: /u, "");
    return fail("PILOT_CHECKOUT_NOT_SNAPSHOT", `${reason} (the command must run from a clean checkout at ${commit})`);
  }
}

/**
 * Import the environment module the configuration pins, from a checkout proven to be exactly
 * `config.implementationCommit` with its exact input digest for schema2; legacy schema1
 * uses `config.appSnapshotCommit` for both implementation and application.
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
  // Version2 separates the product snapshot from the implementation this loader imports.
  const implementationCommit = config.schemaVersion === 2 ? config.implementationCommit : config.appSnapshotCommit;
  const implementationInputDigest = config.schemaVersion === 2 ? config.implementationInputDigest : null;
  if ((config.schemaVersion !== undefined && ![1, 2].includes(config.schemaVersion))
    || (config.schemaVersion !== 2 && (config.implementationCommit !== undefined || config.implementationInputDigest !== undefined))
    || (config.schemaVersion === 2 && (!/^[a-f0-9]{40}$/u.test(implementationCommit || "")
      || typeof implementationInputDigest !== "string" || !/^[a-f0-9]{64}$/u.test(implementationInputDigest))))
    fail("PILOT_IMPLEMENTATION_BINDING_INVALID", "version2 requires a distinct implementation commit and input digest");
  const before = capture(root, implementationCommit, allowGenerated);
  if (implementationInputDigest !== null && before.digest !== implementationInputDigest)
    fail("PILOT_IMPLEMENTATION_CLOSURE_MISMATCH", "the protected implementation input digest differs from the checkout");
  const dependencies = verifyInstalledDependencies(root);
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
  try { after = capture(root, implementationCommit, allowGenerated); }
  catch (error) { fail("PILOT_CHECKOUT_CHANGED_DURING_LOAD", String(error?.message || error).replace(/^pilot environment loader: /u, "")); }
  if (after.digest !== before.digest) fail("PILOT_CHECKOUT_CHANGED_DURING_LOAD", "the checkout changed between verification and import");
  let dependenciesAfter;
  try { dependenciesAfter = verifyInstalledDependencies(root); }
  catch (error) { fail("PILOT_CHECKOUT_CHANGED_DURING_LOAD", String(error?.message || error).replace(/^pilot environment loader: /u, "")); }
  if (dependenciesAfter !== dependencies) fail("PILOT_CHECKOUT_CHANGED_DURING_LOAD", "the installed dependencies changed during import");
  return Object.freeze({ module, checkout: Object.freeze({ root, commit: before.commit, tree: before.tree, digest: before.digest,
    dependencies }) });
}
