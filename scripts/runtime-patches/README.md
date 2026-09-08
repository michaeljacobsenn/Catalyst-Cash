# Bounded request admission and inflight accounting retention

This is a scoped patch to the existing source-watcher-v19 runtime, not a second runtime.
The installed package at ~/.codex/automations/catalyst-cash-catalog-refresh/source-watcher-v19
has NOT been modified or activated.

Base: retained 19.1.0 runtime. diagnostic-bounds.pins.json pins every touched file;
null before means the file must be absent. Refuse application if any pin differs.
diagnostic-bounds.patch applies with git apply -p1 from an isolated copy of that package.

## Admission gate

- One run-owned admission gate reserves at most 40 request starts, synchronously
  before HTTPS I/O, including retries, redirect hops and all source URLs.
- At most two admitted requests are active; same-host starts are at least 2s apart.
- Absolute 15s request timer through body consumption; shared 45s source deadline
  through URLs, redirects, DNS waiting, scheduler waiting and backoff.
- At most four attempts per HTTP hop (initial plus three retries), still subordinate
  to the run gate and source deadline.
- FULL and DIAGNOSTIC share the same gate and the same ceilings. FULL keeps its
  existing governed-release verification, discovery overlay, transport provenance and
  startup recovery; the gate is constructed after those decisions, never instead of them.
- Rendered and agent acquisition remain unresolved under the diagnostic entry only.
  A FULL run keeps its existing acquisition behaviour.
- Diagnostic provenance is explicitly unsigned; no overlay or remote heartbeat.
  No provider calls, paid execution or application-catalog writes are introduced.
- Existing --diagnostic mode accepts --diagnostic-output NEW_DIRECTORY outside Prompts.
  Existing output is refused. Its isolated ledger, captures and cache remain available.

## Request journal and its exact namespace

`publisher.begin(attemptId)` creates the attempt's exclusive inflight namespace and
returns it. The gate is constructed only afterwards and only for that directory, so
`request-admission.txt` shares the namespace's exact lifetime: it stays in
`artifacts/inflight/<attemptId>/` while the attempt is unresolved and travels with the
namespace when the attempt publishes. Raw diagnostic response bodies stay outside the
namespace, under `<stateRoot>/diagnostic-http/`; a FULL attempt writes no capture bytes
there at all, so its namespace never carries unregistered content.

STARTED is fsynced before I/O, so a killed process still shows the reservation it made.
SETTLED closes exactly one earlier STARTED and repeats its association. SETTLED records
that this run's request allowance was reconciled for that request; it asserts nothing
about ledger events, evidence packets or monetary budget, which keep their own pins.
An HTTP response arriving is not by itself a settlement. Before the attempt commits, the
journal is registered as a normal text artifact of that attempt, so publication still
verifies an exact artifact inventory; an unsettled run never reaches that step.

## Retention of unresolved accounting

`startup-recovery.mjs` fails an interrupted RUNNING attempt closed, after which
`control-plane.retentionPins()` no longer pins it by state. `retention.mjs` therefore
reads each inflight namespace's journal before pruning it, and preserves the namespace
whenever the accounting is not provably settled:

- `openRequests` — a durable STARTED with no settlement.
- `journalUnreadable` — unreadable, empty, torn (no final newline), oversized, symlinked
  or non-object records, including a bare `null`.
- `schemaUnsupported` — an unknown record type, or STARTED/SETTLED without an integer id
  and string source/URL association.
- `lifecycleInvalid` — a missing or misplaced LIMITS header, a non-monotonic or reused
  request id, a settlement without its start, or a duplicate settlement.
- `associationInvalid` — a settlement whose source or URL differs from its start.

Each retained namespace reports exactly one reason. `pruneOperationalArtifacts` returns
these counts as `unresolvedInflight`, `retention-health.mjs` validates them and raises
the blocking `RETENTION_UNRESOLVED_INFLIGHT` issue, and the run passes its own attempt
through `activeAttemptIds` so a live journal is never reported as unresolved. Existing
ledger, packet, capture and quota pins are unchanged and still apply independently.

## Qualification

Qualification uses the real run.mjs child-process entry point for the diagnostic path and
the real `observeAdmittedSources` seam, ledger, publisher and transport for the governed
FULL path. The test preloads replace DNS and HTTPS with controlled streams, so no sockets
or live issuer requests are made. They do not bypass manifest, package integrity or
ledger validation. Test copies generate their own package inventory and seal its manifest;
this is test integrity metadata, not a signing/approval event or installation manifest.

Run the existing runtime syntax verifier and these Node tests in the isolated patched copy:
test/diagnostic-entry.test.mjs, test/full-admission-entry.test.mjs,
test/retention-inflight-accounting.test.mjs, test/retention.test.mjs,
test/retention-health.test.mjs, test/startup-recovery.test.mjs,
test/run-capture.test.mjs, test/runtime-package-manifest.test.mjs,
test/secure-transport.test.mjs, test/transport-cache.test.mjs.
The installed runtime package manifest must not be silently restamped to install the patch.

This patch qualifies the shared admission gate and inflight accounting retention. It does
not qualify aggregate daily/monthly request budgets, due scheduling or discovery; those
remain A5 and A2 discovery obligations. No app/shared/worker source changes: app-wide
lanes are not meaningful qualification for this unapplied external-runtime patch.

Cohort: REWARDS_CATALOG has 167 source-debt records with zero associated candidate URLs.
159 candidate entries / 130 unique URLs belong to other records. A live batch still
needs a correctly attributed manifest within an actual authorization. The exact
unresolved roster is retained outside Prompts in Testing and QA/diagnostic-correction-20260908/cohort-manifest.json.

No evidence, approval, receipt or coverage gains are claimed.
