# Bounded request admission, inflight accounting retention, accounting-gated publication, and admitted index discovery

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
An HTTP response arriving is not by itself a settlement.

## One authoritative validator

`lib/request-admission.mjs` owns the judgement. `validateAdmissionJournalText` returns
null when every durably started request carries a valid, exactly associated settlement,
and otherwise the single reason it is unresolved. `readAdmissionJournal` reads a journal
once and judges exactly the bytes it read, so a caller can act on the same content the
validator saw. `lib/retention.mjs` and run finalization both use it, so they can never
disagree about whether accounting settled.

- `openRequests` — a durable STARTED with no settlement.
- `journalUnreadable` — unreadable, empty, torn (no final newline), oversized, symlinked
  or non-object records, including a bare `null`.
- `schemaUnsupported` — an unknown record type, or STARTED/SETTLED without an integer id
  and string source/URL association.
- `lifecycleInvalid` — a missing or misplaced LIMITS header, a non-monotonic or reused
  request id, a settlement without its start, or a duplicate settlement.
- `associationInvalid` — a settlement whose source or URL differs from its start.

## Retention and finalization

`startup-recovery.mjs` fails an interrupted RUNNING attempt closed, after which
`control-plane.retentionPins()` no longer pins it by state. `retention.mjs` therefore
reads each inflight namespace's journal before pruning it and preserves the namespace
whenever the accounting is not provably settled, reporting exactly one reason for each.
`pruneOperationalArtifacts` returns those counts as `unresolvedInflight`,
`retention-health.mjs` validates them and raises the blocking
`RETENTION_UNRESOLVED_INFLIGHT` issue, and the run passes its own attempt through
`activeAttemptIds` so a live journal is never reported as unresolved.

That exemption is a retention rule only. Before it commits, `run.mjs` reads its own
journal through the same validator, ahead of governed-release checkpoints, artifact
writes and the journal's own registration. Unresolved or missing accounting queues a
CRITICAL `STATE_CORRUPT` control event, fails the attempt closed under
`REQUEST_ACCOUNTING_UNRESOLVED`, and leaves the namespace in inflight holding only the
journal: durable, explicitly unresolved, and never published. Registration records
accounting that already settled; it never makes it settled. Existing ledger, packet,
capture and quota pins are unchanged and still apply independently.

## Official-index discovery

`lib/official-index-discovery.mjs` executes one discovery batch, and
`tools/discover-official-index.mjs` is its entry. A batch is data produced
elsewhere: everything it claims is checked against this package's own copy of
the allowlist and the exact cohort before any transport is touched, so a
substituted root, a renamed issuer, a duplicated record or a record from
outside the cohort is refused rather than fetched. Integrity is recomputed from
the batch actually received; a hash a caller carried along establishes nothing.

The module keeps no request ledger. `createAdmittedIndexFetch` binds retrieval
to `fetchPinnedHttps` with the issuer's declared hosts and the same host
scheduler the normal entry uses, so the admission controller reserves every
request, retry and redirect before I/O and owns the ceiling, pacing and
deadlines. `maxIndexRequests` in a batch is only a planning bound on how many
roots it may name. When the controller's allowance runs out the fetch throws,
the batch stops, and the partial result keeps everything already found; any
other transport failure is one unreachable root and the rest still run.

Authority is checked at every hop — each URL in the chain and each host the
transport reports — so a redirect that leaves the declared hosts cannot be
redeemed by landing back on them.

Execution binds to an exclusive attempt namespace, so the request journal
shares that namespace's lifetime and the run finalizes through the same
accounting assertion every other entry uses: unresolved accounting queues its
`STATE_CORRUPT` event, fails the attempt closed and publishes nothing, leaving
the namespace holding only its journal.

Discovery proposes candidates. Every proposal carries `evidence: null` and
`verified: false`, a URL that already belongs to another record is withheld
rather than reassigned, and more than one match is reported as ambiguous rather
than chosen. This is a diagnostic entry: it creates no governed release, no
evidence and no record binding.

## Qualification

Qualification uses the real run.mjs child-process entry point for the diagnostic path and
for governed FULL, plus the real `observeAdmittedSources` seam, ledger, publisher and
transport for the gate's own contracts. The governed FULL fixture builds an actual
synthetic release bundle, binding receipt and matching record release, registers them
through the runtime's own `--coverage-sync` and `tools/sync-record-release.mjs`, and
then runs FULL: every governance check runs unchanged. The test preloads replace DNS and
HTTPS with controlled streams, so no sockets or live issuer requests are made, and inject
a one-shot settlement-write fault. They do not bypass manifest, package integrity,
governance or ledger validation. Test copies generate their own package inventory and
seal its manifest; this is test integrity metadata, not a signing/approval event or
installation manifest.

Run the existing runtime syntax verifier and these Node tests in the isolated patched copy,
with CC_REPO pointing at the app checkout that provides the release builder (the governed
entry tests skip themselves when it is absent):
test/diagnostic-entry.test.mjs, test/discovery-entry.test.mjs,
test/full-admission-entry.test.mjs, test/full-governed-entry.test.mjs,
test/governed-release.test.mjs, test/official-index-discovery.test.mjs,
test/retention-inflight-accounting.test.mjs, test/retention.test.mjs,
test/retention-health.test.mjs, test/startup-recovery.test.mjs,
test/run-capture.test.mjs, test/runtime-package-manifest.test.mjs,
test/secure-transport.test.mjs, test/transport-cache.test.mjs.
The installed runtime package manifest must not be silently restamped to install the patch.

test/fixtures/admission-network.mjs replaces DNS and HTTPS on import, so a preload
can never be silently inert and an unlogged run still opens no socket.

This patch qualifies the shared admission gate, inflight accounting retention,
accounting-gated publication and admitted official-index discovery through the real
governed FULL, diagnostic and discovery entries. It does not qualify aggregate
daily/monthly request budgets, due scheduling, live acquisition or record-level
source qualification; those remain A5, A2 and A3 obligations. No app/shared/worker source changes:
app-wide lanes are not meaningful qualification for this unapplied external-runtime patch.

Cohort: REWARDS_CATALOG has 167 source-debt records with zero associated candidate URLs.
159 candidate entries / 130 unique URLs belong to other records. A live batch still
needs a correctly attributed manifest within an actual authorization. The exact
unresolved roster is retained outside Prompts in Testing and QA/diagnostic-correction-20260908/cohort-manifest.json.

No evidence, approval, receipt or coverage gains are claimed.
