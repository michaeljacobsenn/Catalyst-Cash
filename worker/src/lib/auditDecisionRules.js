const SEVERE_RISK_FLAGS = new Set([
  "floor-breach-risk",
  "transfer-needed",
  "toxic-apr",
  "high-utilization",
  "critical-promo-expiry",
]);

function clamp(value, min = 0, max = 100) {
  return Math.min(max, Math.max(min, value));
}

function getGradeLetter(score) {
  if (score == null) return null;
  if (score >= 97) return "A+";
  if (score >= 93) return "A";
  if (score >= 90) return "A-";
  if (score >= 87) return "B+";
  if (score >= 83) return "B";
  if (score >= 80) return "B-";
  if (score >= 77) return "C+";
  if (score >= 73) return "C";
  if (score >= 70) return "C-";
  if (score >= 67) return "D+";
  if (score >= 63) return "D";
  if (score >= 60) return "D-";
  return "F";
}

function formatMoney(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function copyNextActionMetadata(nextAction = {}) {
  const metadata = {};
  for (const field of [
    "priority",
    "semanticKind",
    "sourceLabel",
    "targetLabel",
    "routeLabel",
    "fundingLabel",
    "targetKey",
    "contributionKey",
    "dueDate",
  ]) {
    if (typeof nextAction[field] === "string" && nextAction[field].trim()) {
      metadata[field] = nextAction[field].trim();
    } else if (nextAction[field] === null) {
      metadata[field] = null;
    }
  }
  if (typeof nextAction.transactional === "boolean") metadata.transactional = nextAction.transactional;
  return metadata;
}

function parseMoney(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const parsed = Number(String(value).replace(/[$,]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRiskFlags(value) {
  return Array.isArray(value)
    ? value.map((flag) => String(flag || "").trim()).filter(Boolean)
    : [];
}

function inferStatusFromSignals(score, riskFlags = []) {
  const numericScore = Number(score);
  if (
    (Number.isFinite(numericScore) && numericScore < 70) ||
    riskFlags.some((flag) => SEVERE_RISK_FLAGS.has(String(flag)))
  ) {
    return "RED";
  }
  if ((Number.isFinite(numericScore) && numericScore < 80) || riskFlags.length > 0) {
    return "YELLOW";
  }
  return "GREEN";
}

function normalizeStatus(value) {
  const normalized = String(value || "").trim().toUpperCase();
  if (normalized.includes("GREEN")) return "GREEN";
  if (normalized.includes("YELLOW")) return "YELLOW";
  if (normalized.includes("RED")) return "RED";
  return "UNKNOWN";
}

function formatRiskFlag(flag) {
  return String(flag || "")
    .split("-")
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

function addFlag(flags, code) {
  if (code && !flags.includes(code)) flags.push(code);
}

function addDays(dateText, days) {
  const date = new Date(`${dateText || new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

function collectProtectedRenewals({ renewals = [], snapshotDate, horizonDays = 21 } = {}) {
  const start = new Date(`${snapshotDate || new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  const end = addDays(snapshotDate, horizonDays);
  if (!Number.isFinite(start.getTime()) || !end) return [];
  return (Array.isArray(renewals) ? renewals : [])
    .map((renewal) => {
      const dueDate = new Date(`${renewal?.nextDue || ""}T12:00:00Z`);
      return {
        name: String(renewal?.name || "").trim(),
        amount: parseMoney(renewal?.amount) || 0,
        due: renewal?.nextDue || "",
        dueTime: dueDate.getTime(),
      };
    })
    .filter((renewal) =>
      renewal.name &&
      renewal.amount > 0 &&
      Number.isFinite(renewal.dueTime) &&
      renewal.dueTime >= start.getTime() &&
      renewal.dueTime <= end.getTime()
    )
    .sort((left, right) => left.dueTime - right.dueTime);
}

function normalizeIncomingNextAction(rawAudit) {
  const nextAction = rawAudit?.nextAction;
  if (nextAction && typeof nextAction === "object") {
    return {
      title: String(nextAction.title || "Next Action").trim(),
      amount: typeof nextAction.amount === "string" ? nextAction.amount : formatMoney(nextAction.amount),
      detail: String(nextAction.detail || nextAction.summary || "").trim(),
      ...copyNextActionMetadata(nextAction),
    };
  }
  const detail = String(nextAction || "").trim();
  return {
    title: detail ? "Next Action" : "",
    amount: null,
    detail,
  };
}

function hasUsableNextAction(rawAudit = {}) {
  const nextAction = rawAudit?.nextAction ?? rawAudit?.structured?.nextAction;
  if (typeof nextAction === "string") return Boolean(nextAction.trim());
  if (!nextAction || typeof nextAction !== "object" || Array.isArray(nextAction)) return false;
  return Boolean(String(nextAction.title || nextAction.detail || "").trim());
}

function buildMissingNextActionDecision({ computedStrategy } = {}) {
  if (!computedStrategy || typeof computedStrategy !== "object" || Array.isArray(computedStrategy)) return null;
  const operationalSurplus = Number(computedStrategy.operationalSurplus || 0);
  if (operationalSurplus > 0) return null;
  return {
    nextAction: {
      title: "No free cash to deploy",
      detail: "Every current dollar above your floor is already spoken for. Protect the floor and avoid optional outflows until more cash lands.",
      amount: formatMoney(0),
      priority: "required",
      semanticKind: "spending-hold",
      targetLabel: "Protected cash",
      sourceLabel: null,
      routeLabel: null,
      transactional: false,
    },
    flags: ["next-action-backfilled"],
    consistency: {
      nextActionBackfilled: true,
    },
  };
}

function buildProtectedAllocationDecision({ operationalSurplus, renewals, formData, computedStrategy }) {
  const amount = Math.max(0, Number(operationalSurplus || 0));
  const obligations = collectProtectedRenewals({
    renewals,
    snapshotDate: formData?.date,
  });
  if (!(amount > 0) || obligations.length === 0) return null;

  const obligationNames = obligations.map((obligation) => obligation.name);
  const moveTitles = [...obligationNames];
  const debtTarget = String(computedStrategy?.debtStrategy?.target || "").trim();
  const debtAmount = Number(computedStrategy?.debtStrategy?.amount || 0);
  if (debtTarget && debtAmount > 0) moveTitles.push(debtTarget);

  return {
    nextAction: {
      title: "Protect near-term obligations",
      amount: formatMoney(amount),
      detail: `Assign the current liquid cash in order: ${obligationNames.join(", ")}. Protect each item below before routing anything to debt payoff or savings.`,
      priority: "required",
      semanticKind: "spending-hold",
      targetLabel: obligationNames[0] || "Protected cash",
      sourceLabel: null,
      routeLabel: "Current cash to protected obligations",
      transactional: false,
    },
    weeklyMoves: moveTitles.map((title) => ({
      title,
      detail: obligationNames.includes(title)
        ? `Protect ${title} before routing current liquid cash to debt payoff or savings.`
        : `Route the planned debt payment to ${title} only after near-term obligations are protected.`,
      amount: null,
      priority: "required",
    })),
    moveTitles,
    flags: ["next-action-reanchored-to-allocation-plan", "weekly-moves-reanchored-to-allocation-plan"],
    consistency: {
      nextActionBackfilled: true,
      weeklyMovesBackfilled: true,
      deterministicPlanReanchored: true,
      expectedOperationalSurplus: amount,
    },
  };
}

export function mirrorClientAuditPolicyDecision({ rawAudit = {}, options = {} } = {}) {
  const flags = [];
  const consistency = {};
  const nativeRiskFlags = normalizeRiskFlags(options.nativeRiskFlags);
  const nativeScore = Number(options.nativeScore);
  const rawScore = Number(rawAudit?.healthScore?.score);
  let score = Number.isFinite(rawScore) ? clamp(Math.round(rawScore)) : null;
  let grade = getGradeLetter(score);
  let status = normalizeStatus(rawAudit?.headerCard?.status || rawAudit?.status);
  const incomingNextAction = normalizeIncomingNextAction(rawAudit);
  let nextAction = incomingNextAction;
  let moveTitles = [];
  let alertText = "";

  if (nativeRiskFlags.length > 0) {
    consistency.nativeRiskFlags = nativeRiskFlags;
  }

  if (score != null && Number.isFinite(nativeScore)) {
    const expectedNativeScore = clamp(Math.round(nativeScore));
    const delta = score - expectedNativeScore;
    consistency.nativeScoreAnchor = expectedNativeScore;
    consistency.nativeScoreDelta = delta;
    if (Math.abs(delta) > 8) {
      score = expectedNativeScore;
      grade = getGradeLetter(score);
      consistency.scoreAnchoredToNative = true;
      addFlag(flags, "health-score-reanchored-to-native");
    }
  }

  const derivedStatus = inferStatusFromSignals(score, nativeRiskFlags);
  if (status !== derivedStatus && (consistency.scoreAnchoredToNative || nativeRiskFlags.length > 0)) {
    status = derivedStatus;
    consistency.statusCorrected = true;
    addFlag(flags, "status-corrected-to-native-risk");
  }

  if (nativeRiskFlags.length > 0) {
    alertText = `Primary risk: ${nativeRiskFlags.slice(0, 3).map(formatRiskFlag).join(", ")}.`;
    consistency.nativeRiskFlagsBackfilled = true;
    addFlag(flags, "native-risk-flags-backfilled");
  }

  const allocationDecision = buildProtectedAllocationDecision({
    operationalSurplus: options.operationalSurplus,
    renewals: options.renewals,
    formData: options.formData,
    computedStrategy: options.computedStrategy,
  });
  if (allocationDecision) {
    nextAction = allocationDecision.nextAction;
    moveTitles = allocationDecision.moveTitles;
    for (const flag of allocationDecision.flags) addFlag(flags, flag);
    Object.assign(consistency, allocationDecision.consistency);
  }

  return {
    mode: "FULL",
    status,
    score,
    grade,
    nextAction,
    moveTitles,
    flags: [...flags].sort(),
    consistency,
    alertText,
  };
}

export function applyRiskStatusCorrectionToAuditPayload(rawAudit = {}, options = {}) {
  if (!rawAudit || typeof rawAudit !== "object" || Array.isArray(rawAudit)) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const nativeRiskFlags = normalizeRiskFlags(options.nativeRiskFlags);
  if (nativeRiskFlags.length === 0) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const rawScore = Number(rawAudit?.healthScore?.score);
  const score = Number.isFinite(rawScore) ? clamp(Math.round(rawScore)) : null;
  const currentStatus = normalizeStatus(rawAudit?.headerCard?.status || rawAudit?.status);
  const correctedStatus = inferStatusFromSignals(score, nativeRiskFlags);
  if (currentStatus === correctedStatus) {
    return { audit: rawAudit, changed: false, decision: { status: correctedStatus, nativeRiskFlags } };
  }

  const primaryRiskAlert = `Primary risk: ${nativeRiskFlags.slice(0, 3).map(formatRiskFlag).join(", ")}.`;
  const existingAlerts = Array.isArray(rawAudit.alertsCard) ? rawAudit.alertsCard : [];
  const nextAlerts = existingAlerts.some((entry) => {
    const detail = typeof entry === "string" ? entry : entry?.detail;
    return String(detail || "").includes(primaryRiskAlert);
  })
    ? existingAlerts
    : [
        ...existingAlerts,
        {
          level: "critical",
          title: "Primary risk",
          detail: primaryRiskAlert,
        },
      ];

  const nextAuditFlags = Array.isArray(rawAudit.auditFlags) ? [...rawAudit.auditFlags] : [];
  nextAuditFlags.push({
    code: "status-corrected-to-native-risk",
    severity: "medium",
    message: `Audit status was corrected to ${correctedStatus} to match native risk signals.`,
    meta: { nativeRiskFlags },
  });
  nextAuditFlags.push({
    code: "native-risk-flags-backfilled",
    severity: "low",
    message: "Primary native risk flags were added to the visible alert copy.",
  });

  const existingRiskFlags = normalizeRiskFlags(rawAudit.riskFlags);
  const nextRiskFlags = [...new Set([...existingRiskFlags, ...nativeRiskFlags])];
  const existingConsistency = rawAudit.consistency && typeof rawAudit.consistency === "object" && !Array.isArray(rawAudit.consistency)
    ? rawAudit.consistency
    : {};

  return {
    audit: {
      ...rawAudit,
      status: correctedStatus,
      headerCard: {
        ...(rawAudit.headerCard && typeof rawAudit.headerCard === "object" ? rawAudit.headerCard : {}),
        status: correctedStatus,
      },
      alertsCard: nextAlerts,
      riskFlags: nextRiskFlags,
      auditFlags: nextAuditFlags,
      consistency: {
        ...existingConsistency,
        nativeRiskFlags,
        statusCorrected: true,
        nativeRiskFlagsBackfilled: true,
      },
    },
    changed: true,
    decision: {
      status: correctedStatus,
      nativeRiskFlags,
      alertText: primaryRiskAlert,
      flags: ["native-risk-flags-backfilled", "status-corrected-to-native-risk"],
    },
  };
}

export function applyScoreAnchoringToAuditPayload(rawAudit = {}, options = {}) {
  if (!rawAudit || typeof rawAudit !== "object" || Array.isArray(rawAudit)) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const nativeScore = Number(options.nativeScore);
  const rawScore = Number(rawAudit?.healthScore?.score);
  if (!Number.isFinite(nativeScore) || !Number.isFinite(rawScore)) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const expectedNativeScore = clamp(Math.round(nativeScore));
  const currentScore = clamp(Math.round(rawScore));
  const scoreDelta = currentScore - expectedNativeScore;
  if (Math.abs(scoreDelta) <= 8) {
    return { audit: rawAudit, changed: false, decision: { nativeScoreAnchor: expectedNativeScore, nativeScoreDelta: scoreDelta } };
  }

  const correctedGrade = getGradeLetter(expectedNativeScore);
  const nextAuditFlags = Array.isArray(rawAudit.auditFlags) ? [...rawAudit.auditFlags] : [];
  nextAuditFlags.push({
    code: "health-score-reanchored-to-native",
    severity: "medium",
    message: `Health score was re-anchored to the native score of ${expectedNativeScore}/100 to keep the audit aligned with deterministic engine signals.`,
    meta: { nativeScore: expectedNativeScore, originalScore: currentScore, scoreDelta },
  });

  const existingConsistency = rawAudit.consistency && typeof rawAudit.consistency === "object" && !Array.isArray(rawAudit.consistency)
    ? rawAudit.consistency
    : {};
  const nextHealthScore = {
    ...(rawAudit.healthScore && typeof rawAudit.healthScore === "object" ? rawAudit.healthScore : {}),
    score: expectedNativeScore,
    grade: correctedGrade,
  };
  const nextStructured = rawAudit.structured && typeof rawAudit.structured === "object" && !Array.isArray(rawAudit.structured)
    ? {
        ...rawAudit.structured,
        healthScore: nextHealthScore,
      }
    : rawAudit.structured;

  return {
    audit: {
      ...rawAudit,
      ...(nextStructured ? { structured: nextStructured } : {}),
      healthScore: nextHealthScore,
      auditFlags: nextAuditFlags,
      consistency: {
        ...existingConsistency,
        nativeScoreAnchor: expectedNativeScore,
        nativeScoreDelta: scoreDelta,
        scoreAnchoredToNative: true,
      },
    },
    changed: true,
    decision: {
      score: expectedNativeScore,
      grade: correctedGrade,
      flags: ["health-score-reanchored-to-native"],
      consistency: {
        nativeScoreAnchor: expectedNativeScore,
        nativeScoreDelta: scoreDelta,
        scoreAnchoredToNative: true,
      },
    },
  };
}

export function applyAllocationGuidanceNormalizationToAuditPayload(rawAudit = {}, options = {}) {
  if (!rawAudit || typeof rawAudit !== "object" || Array.isArray(rawAudit)) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const allocationDecision = buildProtectedAllocationDecision({
    operationalSurplus: options.operationalSurplus,
    renewals: options.renewals,
    formData: options.formData,
    computedStrategy: options.computedStrategy,
  });
  if (!allocationDecision) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const nextAuditFlags = Array.isArray(rawAudit.auditFlags) ? [...rawAudit.auditFlags] : [];
  const existingFlagCodes = new Set(
    nextAuditFlags.map((flag) => String(flag?.code || "")).filter(Boolean)
  );
  const appendFlag = (code, message) => {
    if (existingFlagCodes.has(code)) return;
    existingFlagCodes.add(code);
    nextAuditFlags.push({
      code,
      severity: "medium",
      message,
    });
  };
  appendFlag(
    "next-action-reanchored-to-allocation-plan",
    "Immediate next action was re-anchored to the deterministic allocation plan."
  );
  appendFlag(
    "weekly-moves-reanchored-to-allocation-plan",
    "Weekly move plan was re-anchored to the deterministic allocation plan."
  );

  const moveItems = allocationDecision.weeklyMoves.map((move) => ({
    text: move.detail || move.title,
    title: move.title || null,
    detail: move.detail || null,
    tag: move.priority ? String(move.priority).toUpperCase() : null,
    amount: parseMoney(move.amount),
    targetLabel: move.title || null,
    sourceLabel: null,
    routeLabel: null,
    transactional: false,
  }));
  const existingConsistency = rawAudit.consistency && typeof rawAudit.consistency === "object" && !Array.isArray(rawAudit.consistency)
    ? rawAudit.consistency
    : {};
  const nextStructured = rawAudit.structured && typeof rawAudit.structured === "object" && !Array.isArray(rawAudit.structured)
    ? {
        ...rawAudit.structured,
        nextAction: allocationDecision.nextAction,
        weeklyMoves: allocationDecision.weeklyMoves,
        moveItems,
      }
    : rawAudit.structured;

  return {
    audit: {
      ...rawAudit,
      ...(nextStructured ? { structured: nextStructured } : {}),
      nextAction: allocationDecision.nextAction,
      weeklyMoves: allocationDecision.weeklyMoves,
      moveItems,
      auditFlags: nextAuditFlags,
      consistency: {
        ...existingConsistency,
        ...allocationDecision.consistency,
      },
    },
    changed: true,
    decision: {
      nextAction: allocationDecision.nextAction,
      moveTitles: allocationDecision.moveTitles,
      flags: allocationDecision.flags,
      consistency: allocationDecision.consistency,
    },
  };
}

export function applyStructuredNextActionGenerationToAuditPayload(rawAudit = {}, options = {}) {
  if (!rawAudit || typeof rawAudit !== "object" || Array.isArray(rawAudit)) {
    return { audit: rawAudit, changed: false, decision: null };
  }
  if (hasUsableNextAction(rawAudit)) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const nextActionDecision = buildMissingNextActionDecision({
    computedStrategy: options.computedStrategy,
  });
  if (!nextActionDecision) {
    return { audit: rawAudit, changed: false, decision: null };
  }

  const nextAuditFlags = Array.isArray(rawAudit.auditFlags) ? [...rawAudit.auditFlags] : [];
  const existingFlagCodes = new Set(
    nextAuditFlags.map((flag) => String(flag?.code || "")).filter(Boolean)
  );
  if (!existingFlagCodes.has("next-action-backfilled")) {
    nextAuditFlags.push({
      code: "next-action-backfilled",
      severity: "medium",
      message: "Immediate next action was missing and was rebuilt from deterministic strategy signals.",
    });
  }

  const existingConsistency = rawAudit.consistency && typeof rawAudit.consistency === "object" && !Array.isArray(rawAudit.consistency)
    ? rawAudit.consistency
    : {};
  const nextStructured = rawAudit.structured && typeof rawAudit.structured === "object" && !Array.isArray(rawAudit.structured)
    ? {
        ...rawAudit.structured,
        nextAction: nextActionDecision.nextAction,
      }
    : rawAudit.structured;

  return {
    audit: {
      ...rawAudit,
      ...(nextStructured ? { structured: nextStructured } : {}),
      nextAction: nextActionDecision.nextAction,
      auditFlags: nextAuditFlags,
      consistency: {
        ...existingConsistency,
        ...nextActionDecision.consistency,
      },
    },
    changed: true,
    decision: nextActionDecision,
  };
}

export function mirrorClientDegradedAuditDecision(input = {}) {
  const riskFlags = normalizeRiskFlags(input?.computedStrategy?.auditSignals?.riskFlags);
  const nativeScore = Number(input?.computedStrategy?.auditSignals?.nativeScore?.score || 0);
  const obligations = collectProtectedRenewals({
    renewals: input.renewals,
    snapshotDate: input.formData?.date,
  });
  const obligationNames = obligations.map((obligation) => obligation.name);
  const status = inferStatusFromSignals(nativeScore, riskFlags);
  const detail = obligationNames.length > 0
    ? `Assign the current liquid cash in order: ${obligationNames.join(", ")}. Protect each item below before routing anything to debt payoff or savings.`
    : "Hold spending to preserve your cash buffer this week.";

  return {
    mode: "DEGRADED",
    status,
    score: nativeScore,
    grade: getGradeLetter(nativeScore),
    nextAction: {
      title: obligationNames.length > 0 ? "Protect near-term obligations" : "Preserve cash buffer",
      amount: null,
      detail,
      priority: "required",
      semanticKind: "spending-hold",
      targetLabel: obligationNames[0] || "Protected cash",
      sourceLabel: null,
      routeLabel: obligationNames.length > 0 ? "Current cash to protected obligations" : null,
      transactional: false,
    },
    moveTitles: obligationNames,
    flags: ["degraded-audit-state"],
    consistency: {},
    alertText: riskFlags.map(formatRiskFlag).join(", "),
  };
}
