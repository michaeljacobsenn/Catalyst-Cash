# Inactive bounded watcher selection and configuration

This command verifies and stages an offline selection bundle. It has no installation,
activation, source acquisition, signing, trust, scheduler, or app-admission command.
The canonical candidate builder remains `prepare-freshness-runtime.mjs`; the immutable
base inventory and `deploy/com.catalystcash.catalog-control.plist` are the existing
FULL configuration source. There was no governed installer in that pipeline.

The installation contract pins accepted candidate commit
`4e6b085ad6d04083811d25861eb34ec05b95c44a`, pilot snapshot
`61efa6708dab3caa96607e3fd11f7c3101465ceb`, manifest
`19a7a49dbd9042c430dfe26b9badf781533e850cda805b4adad1a4a13d561462`,
candidate root `a4e3cabb523742ae6f6c39c1d124b407d1d95aa9fcac0e30deaff1d6522f186d`,
and bounded patch `717956848cc7f407929e55220748b6fe880dbb20ffabb922a8bd34628af8af9a`.
The application snapshot and candidate/tooling commit are distinct; this package does
not change either, rebuild the candidate, or generate a release binding.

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
with `CUMULATIVE_WATCHER_ACCOUNTING_UNAVAILABLE`, without launching the bounded child.
Direct bounded arguments exist only as `boundedBlueprint`, explicitly non-executable.
Rehashed configuration/rollback substitutions are semantically rejected. Local artifacts
cannot supply operational authority; package verification always reports BLOCKED.

This guard is necessary: the sealed bounded entry spawns `run.mjs`, whose request
admission journal and source counts are per attempt. It does not call the repository's
`installAcquisitionAccounting` or durable group-campaign locking path. The separate
repository acquisition wrapper accounts for its own fetches, not this watcher child.
Checking 429 starts during staging cannot enforce the remaining 171 or 50-start pilot
allowance at transport/restart time. Do not install the direct bounded blueprint, remove
the guard, rely on NODE_OPTIONS instrumentation, or fetch first and sign retrospectively.

**BLOCKED** pending a supported governed watcher launch/accounting/replay adapter (or
explicit candidate requalification if runtime changes prove necessary), protected
selector/cutover authorization, a legitimate current release for the exact pilot snapshot,
watcher/reviewer/judge role authorization, current revocation authority, and protected
P-256 signer readiness. Distinct reviewer/judge decisions and signer authority must come
from the existing mechanisms. An agent review cannot supply them.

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

The planner/guard opens no network transport or watcher child, so it does not require
a new kernel-denial launcher run. Existing kernel qualification belongs to the unchanged
candidate only and does not qualify the missing cumulative launch adapter.
