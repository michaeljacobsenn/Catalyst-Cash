# Backend and OTA Architecture Audit

Discovery-only architecture audit for Catalyst Cash. No implementation changes are included in this plan.

## 1. Executive Recommendation

- Repo instruction docs named in the audit request were absent; `docs/CODEX_HANDOFF_TOC.md` was used as the closest repo guidance.
- Catalyst Cash already has the right core shape: Worker controls AI calls, prompts, provider keys, model allowlists, quotas, RevenueCat verification, and Plaid token/sync flows.
- Best next move is hybridization: Worker owns policy/enforcement; signed OTA owns public data/templates/copy; client owns native UX, offline/manual flows, cached rendering, and privacy-preserving local state.
- Move frequently changing recommendation, safety, prompt, limit-display, merchant, cancellation-link, and rewards data out of app-release-only code paths.
- Do not move secrets, raw prompts, model routing internals, admin controls, Plaid tokens, RevenueCat secrets, or customer financial payloads client-side.
- Keep server-side enforcement authoritative for Pro, AI cost, Plaid limits, and usage; client-side gates should remain UX hints and offline fallbacks only.
- All backend/OTA systems should be versioned, cacheable, signed where public data is consumed directly, backward-compatible, and fail-safe.

## 2. Classification Table

| Area | Current location | Recommended state | OTA value | Risk | Evidence files |
|---|---|---:|---:|---:|---|
| Ask AI prompts and behavior | Partially backend: Worker prompt/model/safety/quotas; client builds context, local rules, fallback | Worker-owned policy/prompt behavior; client render/cache/fallback | High | High | `worker/src/chatPromptBuilders.js`, `worker/src/index.js`, `src/modules/tabs/AIChatTab.tsx` |
| Run Audit prompts and behavior | Partially backend: Worker prompt/JSON repair; client computes strategy, parses, validates, degrades | Hybrid: Worker policy/audit reasoning; client deterministic fallback | High | High | `worker/src/promptBuilders.js`, `src/modules/contexts/AuditContext.tsx`, `src/modules/utils.js` |
| Audit scoring/recommendation rules | Mostly client deterministic anchors/risk corrections | Move versioned policy engine backend-side; keep cached client fallback | High | High | `src/modules/utils.js`, `src/modules/decisionRules.js` |
| Subscription management and negotiation | Client cancellation links, retention flows, negotiation prompt | OTA public templates/links plus Worker safety; client opens links/renders | High | Medium | `src/modules/tabs/renewals/helpers.ts`, `src/modules/tabs/aiChat/model.ts` |
| Rewards/card recommendations | Client catalog/ranking with OTA catalog injection | Keep local ranking; strengthen signed OTA catalog/versioning | High | Medium | `src/modules/rewardsCatalog.js`, `src/modules/ota.js`, `public/data/catalog.json` |
| Merchant/category intelligence | Client aliases/DB plus backend AI fallback after consent | OTA merchant/category data plus backend AI fallback; keep offline heuristics | High | Medium | `src/modules/merchantIdentity.js`, `src/modules/merchantDatabase.js`, `src/modules/api.js` |
| Plaid config, sync, limits, cache | Worker authoritative; client has UX cooldown/cache behavior | Keep Worker authority; OTA only user-facing limits/messages/status | Medium | High | `worker/src/index.js`, `src/modules/plaid.js`, `src/modules/plaid/connectionState.js` |
| Pro gating, RevenueCat, usage limits | Hybrid: Worker verifies/enforces; client mirrors local state/counters | Preserve; server remains source of truth | High | High | `worker/src/lib/revenueCat.js`, `worker/src/lib/quota.js`, `src/modules/subscription.js` |
| Remote config/flags/kill switches | Minimal `/config`: gating, minVersion, platform, rotating categories | Expand versioned Worker config with cached fail-safe flags | High | High | `worker/src/routes/systemRoutes.js`, `src/modules/api.js`, `src/modules/subscription/gating.js` |
| App copy, disclaimers, links, upgrade messaging | Mostly bundled/site docs and local constants | OTA non-critical copy/links; bundle legal/App Store fallback | Medium | Medium-High | `docs/APP_STORE_CONNECT_RUNBOOK.md`, `src/modules/planCatalog.js` |
| Card/rewards catalog data | Built-in JS plus public OTA JSON | Signed canonical OTA with built-in fallback | High | Medium | `docs/CATALOG_FRESHNESS_PLAN.md`, `src/modules/rewardsCatalog.js` |
| Other changing safety/cost/recommendation logic | Mixed client/Worker | Backend policy registry plus audit logs | High | High | `worker/src/index.js`, `worker/src/chatSafety.js` |

## 3. Top Backend-Move Candidates Ranked By Value

1. Versioned Worker policy pack for audit/chat decision rules, scoring thresholds, debt/risk routing, prompt budgets, and model caps.
2. Signed OTA payloads for rewards catalog, merchant/category maps, cancellation links, negotiation templates, disclaimers, and upgrade copy.
3. Expanded `/config` for feature flags, kill switches, min app version, provider outages, known Plaid institution advisories, and safe limit-display metadata.
4. Server-sourced display config for AI/Plaid/Pro limits, while keeping Worker enforcement authoritative.
5. Audit/chat deterministic policy results returned from Worker, with the current client logic retained as cached/offline fallback.

## 4. Logic That Should Stay Client-Side And Why

Native UX, forms, local validation, layout, animation, haptics, manual-entry flows, offline dashboards, cached Plaid balance display, local encrypted state, pre-send data scrubbing, result rendering, and fast card ranking should stay client-side. These are privacy-sensitive, latency-sensitive, or must work without live backend config.

## 5. Recommended Target Architecture

Worker is the authority for enforcement, prompts, model routing, provider access, quotas, Plaid operations, RevenueCat verification, and safety policy. Signed OTA public data feeds catalogs, merchant intelligence, copy, links, and templates. The client renders stable native UX, consumes cached compatible config, performs offline/manual fallbacks, and treats all client-side gates as advisory for UX only.

## 6. Config/Version/Cache/Fallback Strategy

Use `schemaVersion`, `policyVersion`, `catalogVersion`, `copyVersion`, `minAppVersion`, `generatedAt`, `reviewedAt`, `expiresAt`, `ttlSeconds`, `etag`, and signature metadata. Load cached config synchronously, refresh in background, apply only compatible versions, and keep bundled defaults. Security, paid access, AI cost, and Plaid enforcement fail closed or conservative; public recommendations may serve stale with clear internal freshness state.

## 7. OTA Realism

Updates possible on restart/reopen:

- Worker prompts/policies.
- Model routing/caps.
- AI/Plaid kill switches.
- Known outage messages.
- Merchant/category data.
- Rewards catalog.
- Cancel links.
- Negotiation templates.
- Non-critical copy.
- Disclaimers.
- Upgrade messaging.

Updates requiring app release:

- Native screens/layout.
- New permissions or entitlements.
- Info.plist/Plaid redirect changes.
- Incompatible local schemas/parsers.
- New offline engine behavior that cannot be safely represented in old clients.
- New RevenueCat product/entitlement names requiring StoreKit/App Review setup.
- Material privacy disclosure changes.

## 8. Implementation Phases

| Phase | Scope | Likely files | Risk | Verification | Stop point |
|---|---|---|---:|---|---|
| 1 | Define Worker config/policy contract | `worker/src/routes/systemRoutes.js`, `worker/src/index.js`, `src/modules/api.js`, `src/modules/subscription/gating.js` | High | Config smoke tests, old-client unknown-field tolerance | `/config` expanded but backward compatible |
| 2 | Signed OTA public data | `src/modules/ota.js`, `src/modules/rewardsCatalog.js`, `src/modules/merchantDatabase.js`, `public/data/*` | Medium | Schema/signature validation, cache/fallback tests | Catalog/templates load from OTA with bundled fallback |
| 3 | Move decision policy backend-side | `src/modules/decisionRules.js`, `src/modules/utils.js`, `worker/src/*` policy modules | High | Golden audit/chat fixtures before/after | Worker returns policy decisions matching current behavior |
| 4 | Client cache/render integration | `src/modules/contexts/AuditContext.tsx`, `src/modules/tabs/AIChatTab.tsx`, renewal/rewards modules | Medium | Offline, stale cache, reopen, no-consent paths | Client uses backend/OTA when valid and falls back safely |
| 5 | Enforcement hardening/auditability | `worker/src/lib/quota.js`, `worker/src/lib/revenueCat.js`, Plaid routes, admin logs | High | RevenueCat/Plaid/AI quota regression tests | No paid/cost feature depends solely on client state |

## 9. Biggest Risks/Unknowns

- Moving audit scoring without golden fixtures could change money guidance silently.
- OTA copy/templates can create App Store or financial-advice risk if not reviewed and versioned.
- Rewards/catalog signatures appear planned but not fully authoritative yet.
- Client still has substantial deterministic recommendation behavior; backend migration should be incremental, not a rewrite.
- Limit display and actual enforcement must stay separated: display may be OTA, enforcement must remain Worker-side.
- Privacy promises depend on not centralizing raw financial payload storage; backend policy should avoid retaining customer financial details beyond current documented telemetry.
