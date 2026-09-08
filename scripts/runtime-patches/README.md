# Observational diagnostic correction

This is a scoped patch to the existing source-watcher-v19 runtime, not a second runtime.
The installed package at ~/.codex/automations/catalyst-cash-catalog-refresh/source-watcher-v19
has NOT been modified or activated.

Base: retained 19.1.0 runtime. diagnostic-bounds.pins.json pins every touched file;
null before means the file must be absent. Refuse application if any pin differs.
diagnostic-bounds.patch applies with git apply -p1 from an isolated copy of that package.

Changes:
- One diagnostic-run admission gate reserves at most 40 request starts, synchronously
  before HTTPS I/O, including retries, redirect hops and all source URLs.
- At most two admitted requests are active; same-host starts are at least 2s apart.
- Absolute 15s request timer through body consumption; shared 45s source deadline
  through URLs, redirects, DNS waiting, scheduler waiting and backoff.
- At most four attempts per HTTP hop (initial plus three retries), still subordinate
  to the run gate and source deadline. Rendered and agent paths remain unresolved.
- Existing --diagnostic mode accepts --diagnostic-output NEW_DIRECTORY outside Prompts.
  Existing output is refused. Its isolated ledger, captures and cache remain available;
  request STARTED records are fsynced before I/O and survive process termination.
- Diagnostic provenance is explicitly unsigned; no overlay or remote heartbeat.
  No provider calls, paid execution or application-catalog writes are introduced.

Qualification uses the real run.mjs child-process entry point. The test preload replaces
DNS and HTTPS with controlled streams, so no sockets or live issuer requests are made.
It does not bypass manifest, package integrity or ledger validation. Test copies generate
their own package inventory and seal its manifest; this is test integrity metadata, not
a signing/approval event or installation manifest for the operational package.

Run the existing runtime syntax verifier and these Node tests in the isolated patched copy:
test/diagnostic-entry.test.mjs, test/run-capture.test.mjs,
test/secure-transport.test.mjs, test/transport-cache.test.mjs.
The installed runtime package manifest must not be silently restamped to install the patch.

No app/shared/worker source changes: app-wide lanes are not meaningful qualification
for this unapplied external-runtime patch. Runtime-focused checks are the milestone.

Cohort: REWARDS_CATALOG has 167 source-debt records with zero associated candidate URLs.
159 candidate entries / 130 unique URLs belong to other records. A live batch still
needs a correctly attributed manifest within an actual authorization. The exact
unresolved roster is retained outside Prompts in Testing and QA/diagnostic-correction-20260908/cohort-manifest.json.

No evidence, approval, receipt or coverage gains are claimed.
