// Markdown rendering for the freshness baseline.
//
// The renderer is deliberately dumb: it reformats the artifact and computes
// nothing. Any number that appears here also appears in freshness-status.json,
// so the prose and the machine artifact cannot drift.

function table(headers, rows) {
  const head = `| ${headers.join(" | ")} |`;
  const rule = `| ${headers.map(() => "---").join(" | ")} |`;
  const body = rows.map((cells) => `| ${cells.join(" | ")} |`).join("\n");
  return rows.length === 0 ? `${head}\n${rule}\n| ${headers.map(() => "-").join(" | ")} |` : `${head}\n${rule}\n${body}`;
}

function yesNo(value) {
  if (value === true) return "yes";
  if (value === false) return "no";
  return "unknown";
}

function renderHeader(status) {
  const structural = status.metrics.structural;
  const current = status.metrics.currentness;
  return [
    "# Catalyst Cash freshness status",
    "",
    `Generated ${status.generatedAt}. Schema ${status.schemaVersion}.`,
    "",
    `**Scope.** ${status.scope}`,
    "",
    "## Headline",
    "",
    "Structural validity and currentness are reported separately and must not be",
    "combined. Both statements below are true at the same time.",
    "",
    table(["Dimension", "Value", "Meaning"], [
      [
        "Structural",
        `${structural.registryClassifiedSurfaceCount}/${structural.surfaceCount} surfaces classified,`
        + ` ${structural.recordsWithKnownSourceStrategy ?? "unknown"}/${structural.recordDenominator}`
        + " records have a source strategy",
        "Described, classified, and wired. Proves nothing about stored values.",
      ],
      [
        "Currentness",
        `${current.currentSurfaceCount}/${current.surfaceDenominator} surfaces current,`
        + ` ${current.verifiedRecords}/${current.recordDenominator} records verified`,
        "What is actually proven right now.",
      ],
      [
        "Serving",
        `safe-serving ${status.metrics.serving.safeServingNumerator}/${status.metrics.serving.denominator},`
        + ` releaseBound ${yesNo(status.metrics.serving.releaseBound)}`,
        "Policy coverage of 100% means every row is correctly withheld, not fresh.",
      ],
      [
        "Monetary",
        `${status.metrics.monetary.eligible}/${status.metrics.monetary.denominator} eligible for`
        + " automatic monetary guidance",
        "Withheld records cannot drive financial recommendations.",
      ],
    ]),
  ].join("\n");
}

function renderSurfaces(status) {
  const rows = status.surfaces.map((surface) => [
    `\`${surface.surfaceId}\``,
    surface.maintenanceClass || "UNCLASSIFIED",
    surface.currentness.state,
    surface.records
      ? `${surface.records.verified}/${surface.records.denominator}`
      : (surface.maintenance ? "n/a" : "n/a"),
    surface.records ? String(surface.records.sourceDiscoveryDebt) : "-",
    `${surface.freshness?.tightDays ?? "?"}/${surface.freshness?.slowDays ?? "?"}d`,
    surface.owner,
    surface.nextAction.kind,
    surface.nextAction.blocker ? `blocked: ${surface.nextAction.authority}` : "actionable",
  ]);
  return [
    "## Every surface",
    "",
    "No row is omitted for having zero records, a human owner, or a replica",
    "classification. An empty active frontier still carries a required disposition.",
    "",
    table(
      ["Surface", "Class", "State", "Verified", "Source debt", "Tight/slow", "Owner", "Next action", "Status"],
      rows,
    ),
  ].join("\n");
}

function renderBacklog(status, limit = 20) {
  const rows = status.backlog.slice(0, limit).map((entry) => [
    String(entry.rank),
    `\`${entry.surfaceId}\``,
    String(entry.impactScore),
    String(entry.recordDenominator),
    entry.actionable ? "actionable" : `blocked (${entry.authority})`,
    entry.action,
  ]);
  const blocked = status.backlog.filter((entry) => !entry.actionable).length;
  return [
    "## Ranked backlog",
    "",
    `${status.backlog.length} surfaces are not current. ${status.backlog.length - blocked} are`
    + ` actionable without new authority; ${blocked} need an authority named in the row.`,
    "",
    "Ranking weights deadline pressure, risk, whether the surface reaches money,",
    "and how many records are at stake. Blocked rows are ranked with everything",
    "else, because a blocked row is still the most valuable thing to unblock.",
    "",
    table(["#", "Surface", "Impact", "Records", "Status", "Action"], rows),
    "",
    limit < status.backlog.length
      ? `_${status.backlog.length - limit} further rows are in freshness-status.json._`
      : "",
  ].join("\n");
}

function renderOperations(status) {
  const monitors = (status.operations.monitors || []).map((entry) => [
    `\`${entry.id}\``,
    entry.kind,
    entry.state,
    entry.reason || "-",
    entry.detail?.deploymentObserved === true ? "observed" : "not observed",
    entry.detail?.alertDeliveryObserved === true ? "observed" : "not observed",
  ]);
  const schedulers = status.operations.schedulers.map((entry) => [
    `\`${entry.id}\``,
    entry.kind,
    entry.state,
    entry.reason || "-",
  ]);
  const releasePaths = status.operations.releasePaths.map((entry) => [
    `\`${entry.id}\``,
    entry.kind,
    entry.state,
    entry.verifiedReleaseConsumption,
    entry.note,
  ]);
  return [
    "## Operations",
    "",
    "`configured` means a definition exists in source. `installed` means it is present",
    "on this host. `enabled` means the host would run it. Nothing here reaches",
    "independently observed: that needs a second system.",
    "",
    "### Independent monitoring",
    "",
    "Source-contract signals describe only this checkout. Deployment and alert-delivery",
    "columns remain separate first-hand observations and fail closed when unavailable.",
    "",
    table(["Monitor", "Kind", "State", "Reason", "Deployment", "Alert delivery"], monitors),
    "",
    "### Schedulers and execution",
    "",
    table(["Job", "Kind", "State", "Reason"], schedulers),
    "",
    "### Release and publication paths",
    "",
    "Each path is a way approved bytes can reach a user. Enumerating a path is not",
    "the same as binding it to a verified release.",
    "",
    table(["Path", "Kind", "State", "Verified release consumption", "Note"], releasePaths),
  ].join("\n");
}

function renderRetained(status) {
  const retained = status.operations.retainedRuntime;
  if (!retained.available) {
    return [
      "## Retained external watcher runtime",
      "",
      `Not inspected: \`${retained.reason}\`.`,
    ].join("\n");
  }
  const counts = retained.counts;
  const reconciliation = status.retainedSourceReconciliation;
  return [
    "## Retained external watcher runtime",
    "",
    "This is a different runtime snapshot. Its sources are not current coverage and",
    "its pending events are not resolved work.",
    "",
    table(["Metric", "Value"], [
      ["Active surfaces", `${counts.activeSurfaceCount}/${counts.surfaceCount}`],
      ["Active sources", `${counts.activeSourceCount}/${counts.sourceCount}`],
      ["Registered source URLs", String(counts.sourceUrlCount)],
      ["Legacy `source_facts` rows", `${counts.legacySourceFactCount} (${retained.legacySourceFactInterpretation})`],
      ["Pending events", `${counts.pendingEventCount} across ${counts.pendingEventFingerprintCount} distinct fingerprints`],
      ["Acknowledged events", String(counts.acknowledgedEventCount)],
      ["Observations / capture objects", `${counts.observationCount} / ${counts.captureObjectCount}`],
      ["Verified packets", String(counts.verifiedPacketCount)],
      ["Last committed FULL attempt", retained.lastCommittedFullAttemptAt || "none"],
    ]),
    "",
    "### Pending events by category",
    "",
    table(["Category", "Severity", "Count", "Distinct fingerprints", "Distinct sources", "First seen", "Last seen"],
      retained.pendingByCategory.map((entry) => [
        entry.category,
        entry.severity,
        String(entry.count),
        String(entry.distinctFingerprints),
        String(entry.distinctSources),
        entry.firstSeenAt,
        entry.lastSeenAt,
      ])),
    "",
    "Every pending event carries a distinct fingerprint, so none can be dismissed as a",
    "naive duplicate. They require revalidation against current source and record",
    "hashes, not bulk acknowledgement.",
    "",
    "### Source reconciliation",
    "",
    reconciliation.reconciled
      ? table(["Set", "Count", "Meaning"], [
        ["Retained registered URLs", String(reconciliation.retainedUniqueUrlCount),
          "Registered by the older runtime snapshot."],
        ["Current plan candidate URLs", String(reconciliation.currentUniqueUrlCount),
          "Derived from the current watch plan."],
        ["Shared", String(reconciliation.sharedUrlCount),
          "Registration overlap only; proves no evidence."],
        ["Retained only", String(reconciliation.retainedOnlyUrlCount),
          "Unbound legacy registrations awaiting identity reconciliation."],
        ["Current only", String(reconciliation.currentOnlyUrlCount),
          "Never fetched by this runtime."],
      ])
      : `Not reconciled: \`${reconciliation.reason}\`.`,
  ].join("\n");
}

function renderAssets(status) {
  const cardArt = status.assets.cardArt;
  return [
    "## Assets",
    "",
    table(["Group", "Surface", "Files"],
      status.assets.nonAstGroups.map((group) => [
        `\`${group.groupId}\``,
        `\`${group.surfaceId}\``,
        String(group.fileCount),
      ])),
    "",
    cardArt.available
      ? [
        "### Card art",
        "",
        table(["Metric", "Value"], [
          ["Manifest entries", String(cardArt.manifestEntryCount)],
          ["Eligible cards covered", `${cardArt.coveredEligibleCardCount}/${cardArt.eligibleCardCount}`],
          ["Missing eligible cards", String(cardArt.missingEligibleCardCount)],
          ["Entries advertising a retina path", String(cardArt.entriesWithRetinaPath)],
          ["Manifest keys with no catalog card", String(cardArt.danglingManifestKeyCount)],
        ]),
        "",
        cardArt.note,
      ].join("\n")
      : `### Card art\n\nNot inspected: \`${cardArt.reason}\`.`,
  ].join("\n");
}

function renderPrivateBoundary(status) {
  return [
    "## Private operational data boundary",
    "",
    "These refresh obligations are real but are not public catalog evidence. They are",
    "listed so they cannot be forgotten and so their absence from the catalog metrics",
    "is not read as an absence of obligation.",
    "",
    table(["Domain", "Refresh owner", "Age signal", "Failure behavior", "Rule"],
      status.privateDataBoundary.map((entry) => [
        entry.domain,
        entry.refreshOwner,
        entry.ageSignal,
        entry.failureBehavior,
        entry.rule,
      ])),
  ].join("\n");
}

export function renderFreshnessReport(status) {
  return [
    renderHeader(status),
    renderSurfaces(status),
    renderBacklog(status),
    renderOperations(status),
    renderRetained(status),
    renderAssets(status),
    renderPrivateBoundary(status),
    status.validatorErrors.length > 0
      ? `## Validator errors\n\n${status.validatorErrors.map((error) => `- \`${error}\``).join("\n")}`
      : "## Validator errors\n\nNone. A clean validator run is consistent with zero current records.",
    "",
  ].join("\n\n");
}
