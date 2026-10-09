# Inactive bounded watcher selection and configuration

This command verifies and stages an offline selection bundle. It has no installation,
activation, source acquisition, signing, trust, scheduler, or app-admission command.
The canonical candidate builder remains `prepare-freshness-runtime.mjs`; the immutable
base inventory and `deploy/com.catalystcash.catalog-control.plist` are the existing
FULL configuration source. There was no governed installer in that pipeline.

The D1-requalified installation contract pins accepted candidate commit
`9b24bee9e73fb9453f4b881c936f80f7776b6fa0`, pilot snapshot
`53fc45d9cb2c0b00488167997945b4aae5d89e70`, manifest
`67f854614d0c3e2f2cb87b12e1f14fd2816c95712e02688d72a532eb48f537d0`,
candidate root `87da665dec699110a3f417ff30f8aa65f5dc623a8203e20723781237ea9ceb35`,
and bounded patch `3975835d1e662dc4bd676ccf8b54d45e7723469cafd062e03a32bd612b09a572`.
The candidate was rebuilt by the canonical governed builder against the adopted D1
catalog, source baseline, census v30.1, floors v4 and application snapshot. The
prior pre-D1 tuple is historical evidence only and is superseded by this
requalification; its candidate and failure evidence remain preserved.

```sh
node scripts/option-b-installation-package.mjs --stage \
  --candidate /private/tmp/option-b-bounded-runtime-candidate-final-20260912ac/runtime \
  --prior-runtime /Users/michaeljacobsen/.codex/automations/catalyst-cash-catalog-refresh/source-watcher-v19 \
  --full-plist /Users/michaeljacobsen/Library/LaunchAgents/com.catalystcash.catalog-control.plist \
  --output /private/tmp/NEW-INACTIVE-REVIEW-PACKAGE
node scripts/option-b-installation-package.mjs --verify /private/tmp/NEW-INACTIVE-REVIEW-PACKAGE
```

Staging verifies the original pinned verifier bytes before importing those exact bytes,
checks both runtime inventories, immutable candidate metadata, the accepted Git object
and public dependency bytes, the closed ten-record manifest, signer/revocation contracts,
and the unchanged singular 429/600 ledger. Protected files are never opened; only
configuration references in the FULL plist are inspected. Alternate executable, state,
trust, signer references and any changed input refuse. Public key/source hashes establish
integrity only; they do not establish protected key usability or role authorization.

The stage preserves raw FULL plist bytes and pins the prior runtime. It commits one
complete offline package by fsync and rename under an exclusive parent-directory lock.
Write/verification failure removes only that transaction's temporary directory; previous
packages/runtime/plist remain unchanged. A process crash retains its owner lock and
partial stage; inspect PID and immutable evidence before supervised lock recovery. Do
not auto-clear locks or restore operational ledgers. Staging rollback has been tested;
protected installation/launchd cutover and its atomic rollback have not been performed
or qualified. A future protected selection must switch the whole configuration bundle
as one unit, preserving the exact prior bytes; two independent in-place rewrites are
not an atomic cutover. No implementation of that protected cutover exists here.

The actual staged plist is Disabled, has no schedule, RunAtLoad, KeepAlive or heartbeat,
and invokes only `--launch-preflight`. The guard revalidates the package then exits 78
with `OPERATIONAL_AUTHORITY_UNAVAILABLE`, without launching the bounded child. Before
that refusal it requires the exact qualified root and the pinned cumulative-accounting
runtime linkage: durable 600-global / 50-pilot / five-per-group admission, manifest and
restart replay, and transport admission. Missing, mixed, tampered or unqualified runtime
or package-capability bytes refuse closed. Direct bounded arguments exist only as
`boundedBlueprint`, explicitly non-executable. Rehashed configuration/rollback or
capability-metadata substitutions are semantically rejected. Local artifacts cannot
supply operational authority; package verification always reports BLOCKED.

This guard is necessary because a verified capability does not issue operational
authority. It cannot supply the protected roles, current governed release, revocation
state, P-256 readiness, selector/cutover decision, installation decision, or supervised
pilot authorization. Do not install the direct bounded blueprint, remove the guard, rely
on NODE_OPTIONS instrumentation, or fetch first and sign retrospectively.

**BLOCKED** pending operational authority for a governed watcher launch, protected
selector/cutover authorization, a legitimate current release for the exact pilot snapshot,
watcher/reviewer/judge role authorization, current revocation authority, and protected
P-256 signer readiness. The candidate retains the repository's cumulative accounting and
replay implementation; this inactive package does not grant the operational roles, current
release, or protected cutover authority needed to invoke it. Distinct reviewer/judge
decisions and signer authority must come from the existing mechanisms. An agent review
cannot supply them.

Legacy `option-b-pilot-package.mjs --check` still refuses the integration checkout after
these new files because its frozen snapshot boundary excludes installation tooling. Do
not widen that rule, update the manifest to this tooling commit, or issue a native release
from the wrong HEAD. Use the accepted frozen application/release checkout for any later
legitimately authorized operation; final freshness belongs after launch/authority readiness.

Focused tests require explicit bindings to preserved candidate/prior roots:

```sh
OPTION_B_CANDIDATE_ROOT=/private/tmp/option-b-bounded-runtime-candidate-final-20260912ac/runtime \
OPTION_B_PRIOR_RUNTIME=/Users/michaeljacobsen/.codex/automations/catalyst-cash-catalog-refresh/source-watcher-v19 \
npx vitest run scripts/option-b-installation-package.test.mjs
```

The planner/guard opens no network transport or watcher child. Kernel-denial qualification
must be rerun for each exact candidate tuple; the requalified run is recorded with this
package and does not authorize launch or cutover.

## D1-bound requalification record (2026-09-14)

The adopted D1 catalog is the governed input. A disposable replay with the historical
candidate refused closed with `dependency mismatch: public/data/catalog.json`; the
canonical input is the `public/data/catalog.json` artifact produced by
`npm run catalog:rewards:sync` (and its site mirror), not a hand-edited candidate file.
The canonical builder then produced the retained candidate at
`eight-gate-reconciliation-b52ede4e/requalified/d1-bound-candidate-final2/runtime`.
Its governed identity is root `87da665dec699110a3f417ff30f8aa65f5dc623a8203e20723781237ea9ceb35`,
720 files, patch `819eeb35e1d5f91b1245fdf83f2b5735a578478b0aadd821100dc571dc8fd5b8`,
bounded patch `3975835d1e662dc4bd676ccf8b54d45e7723469cafd062e03a32bd612b09a572`,
and executable patch `86496657dbb8b64e18995d65c2732b4faaa544e87565fa6e68a26b6496be8b9f`.
The manifest digest is `67f854614d0c3e2f2cb87b12e1f14fd2816c95712e02688d72a532eb48f537d0`
and binds snapshot `53fc45d9cb2c0b00488167997945b4aae5d89e70` plus catalog
`909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5`.

The prior accepted tuple and its dependency-mismatch evidence remain under the
continuation `historical/accepted-candidate-a21ddcd1/` directory and are superseded,
not deleted. Focused candidate/runtime, selector, replay, tamper, unauthorized-path,
FULL-preservation, syntax, typecheck, lint, build, scorecard, manifest and diff checks
passed. The established macOS denial lane passed 32 files / 478 tests under the external
`sandbox-exec` boundary: both preflight and child exit were status 0, with
`NETWORK_DENIAL_PROVEN` and child code 0. Raw preflight/loopback/exit records are retained
under `requalified/macos-kernel/`.
