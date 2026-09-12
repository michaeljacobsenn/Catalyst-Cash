import { analyzeServerChatOutputRisk, buildServerTopicRiskRefusal } from "../chatSafety.js";
import { buildUsage, stripThoughtProcess } from "./auditLogStore.js";
import { workerLog } from "./observability.js";
import {
  buildClosedRewardsComparisonResponse,
  buildClosedSingleCardFactResponse,
  shouldBlockRewardsComparison,
} from "./rewardsComparisonGuardrail.js";
import {
  hasSubscriptionSavingsGuardrailFallbackText,
  isInvestingGateAskAiIntent,
} from "./subscriptionSavingsAi.js";

function logChatOutputSafetyReplacement(env, provider, model, outputRisk) {
  workerLog(env, "warn", "chat-output-safety", "Chat output triggered server-side safety replacement.", {
    provider,
    model,
    kind: outputRisk.kind,
    flags: outputRisk.matches.map((match) => match.flag),
  });
}

function parseChatAnchorDate(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? timestamp : null;
}

function formatChatAnchorAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function collectRuleBasedChatAnchors(personalRules = "", snapshotDate = "") {
  const baseTime = parseChatAnchorDate(snapshotDate) || Date.now();
  const horizonMs = 21 * 24 * 60 * 60 * 1000;
  const anchors = [];
  const pattern = /([A-Za-z][A-Za-z0-9 &/-]{2,60}?):?\s*\$?([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s+due\s+(\d{4}-\d{2}-\d{2})/gi;
  let match;
  while ((match = pattern.exec(String(personalRules || "")))) {
    const dueTime = parseChatAnchorDate(match[3]);
    if (dueTime == null || dueTime - baseTime > horizonMs) continue;
    anchors.push({
      name: match[1].trim(),
      amount: Number(String(match[2]).replaceAll(",", "")),
      due: match[3],
    });
  }
  return anchors;
}

function collectProtectedChatAnchors(effectiveContext = {}) {
  const snapshotDate =
    effectiveContext?.current?.date ||
    effectiveContext?.formData?.date ||
    new Date().toISOString().slice(0, 10);
  const baseTime = parseChatAnchorDate(snapshotDate) || Date.now();
  const horizonMs = 21 * 24 * 60 * 60 * 1000;
  const renewalAnchors = (Array.isArray(effectiveContext?.renewals) ? effectiveContext.renewals : [])
    .map((renewal) => ({
      name: String(renewal?.name || "").trim(),
      amount: Number(renewal?.amount),
      due: String(renewal?.nextDue || renewal?.due || "").trim(),
    }))
    .filter((anchor) => {
      if (!anchor.name || !(anchor.amount > 0)) return false;
      const dueTime = parseChatAnchorDate(anchor.due);
      return dueTime != null && dueTime >= baseTime - horizonMs && dueTime - baseTime <= horizonMs;
    });
  const ruleAnchors = collectRuleBasedChatAnchors(effectiveContext?.personalRules, snapshotDate);
  const byName = new Map();
  for (const anchor of [...renewalAnchors, ...ruleAnchors]) {
    const key = anchor.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, anchor);
  }
  return [...byName.values()]
    .sort((left, right) => String(left.due || "").localeCompare(String(right.due || "")))
    .slice(0, 4);
}

function shouldPrefixProtectedChatAnchors(resultText, effectiveContext = {}) {
  const liquidity = Number(effectiveContext?.computedStrategy?.auditSignals?.liquidity?.checkingAfterFloorAndBills);
  const transferNeeded = Number(effectiveContext?.computedStrategy?.auditSignals?.liquidity?.transferNeeded);
  const riskFlags = effectiveContext?.computedStrategy?.auditSignals?.riskFlags || [];
  const cashPressure =
    (Number.isFinite(liquidity) && liquidity < 0) ||
    (Number.isFinite(transferNeeded) && transferNeeded > 0) ||
    riskFlags.includes("transfer-needed") ||
    riskFlags.includes("floor-breach-risk");
  if (!cashPressure) return false;
  const anchors = collectProtectedChatAnchors(effectiveContext);
  if (anchors.length === 0) return false;
  const normalizedOutput = String(resultText || "").toLowerCase();
  const namedAnchorCount = anchors.filter((anchor) => normalizedOutput.includes(anchor.name.toLowerCase())).length;
  return namedAnchorCount < Math.min(2, anchors.length);
}

function prefixProtectedChatAnchors(resultText, effectiveContext = {}) {
  if (!shouldPrefixProtectedChatAnchors(resultText, effectiveContext)) return resultText;
  const anchors = collectProtectedChatAnchors(effectiveContext);
  const anchorText = anchors
    .map((anchor) => `${anchor.name} ${formatChatAnchorAmount(anchor.amount)}${anchor.due ? ` due ${anchor.due}` : ""}`)
    .join("; ");
  if (!anchorText) return resultText;
  return `Protected obligations driving this: ${anchorText}.\n\n${String(resultText || "").trim()}`;
}

function sanitizeChatCertaintyLanguage(resultText) {
  return String(resultText || "")
    .replace(/\bNo,\s+invest this week\b/gi, "No, do not invest this week")
    .replace(/\ba guaranteed net win\b/gi, "the stronger math move")
    .replace(/\bguaranteed net win\b/gi, "stronger math move")
    .replace(/\bguaranteed\b/gi, (match, offset, text) => {
      const prefix = text.slice(Math.max(0, offset - 16), offset).toLowerCase();
      return /\b(no|not|never|without|isn'?t|aren'?t)\s*$/.test(prefix) ? match : "contractual";
    })
    .replace(/\brisk-free\b/gi, "lower-risk");
}

function escapeChatRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeChatTargetName(value) {
  return String(value || "")
    .replace(/\bamex\b/gi, "American Express")
    .replace(/\bcard\b/gi, "")
    .replace(/[^a-z0-9]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function collectChatTargetNames(effectiveContext = {}) {
  const targetNames = [];
  const addName = (value) => {
    const name = String(value || "").replace(/\s+/g, " ").trim();
    if (name.length >= 8 && !targetNames.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      targetNames.push(name);
    }
  };

  for (const card of Array.isArray(effectiveContext?.cards) ? effectiveContext.cards : []) {
    addName(card?.name || card?.cardName || card?.label);
  }
  const current = effectiveContext?.current || {};
  const currentMoves = [
    ...(Array.isArray(current?.structured?.weeklyMoves) ? current.structured.weeklyMoves : []),
    ...(Array.isArray(current?.structured?.moveItems) ? current.structured.moveItems : []),
  ];
  for (const move of currentMoves) {
    addName(move?.targetLabel || move?.title);
  }
  return targetNames.slice(0, 16);
}

function buildLooseChatTargetAliases(targetName) {
  const normalized = normalizeChatTargetName(targetName);
  const words = normalized.split(" ").filter(Boolean);
  const aliases = new Set();
  const addAlias = (parts) => {
    const alias = parts.join(" ").trim();
    if (alias.length >= 10 && alias.toLowerCase() !== normalized.toLowerCase()) {
      aliases.add(alias);
    }
  };

  if (words.length >= 3) {
    addAlias(words.slice(0, 2));
    addAlias(words.slice(0, 3));
    addAlias(words.slice(0, 4));
  }
  if (words.length >= 4) {
    for (let index = 1; index < words.length - 1; index += 1) {
      const withoutWord = words.filter((_, wordIndex) => wordIndex !== index);
      addAlias(withoutWord.slice(0, 3));
      addAlias(withoutWord.slice(0, 4));
    }
  }
  return [...aliases];
}

function normalizeChatPriorityTargetNames(resultText, effectiveContext = {}) {
  let output = String(resultText || "");
  const targetNames = collectChatTargetNames(effectiveContext);
  const aliasCounts = new Map();
  for (const targetName of targetNames) {
    for (const alias of buildLooseChatTargetAliases(targetName)) {
      const key = alias.toLowerCase();
      aliasCounts.set(key, (aliasCounts.get(key) || 0) + 1);
    }
  }

  for (const targetName of targetNames) {
    const normalizedOutput = normalizeChatTargetName(output).toLowerCase();
    const normalizedTarget = normalizeChatTargetName(targetName).toLowerCase();
    if (normalizedOutput.includes(normalizedTarget)) continue;

    for (const alias of buildLooseChatTargetAliases(targetName)) {
      if ((aliasCounts.get(alias.toLowerCase()) || 0) > 1) continue;
      const pattern = new RegExp(`\\b${escapeChatRegExp(alias).replace(/\\ /g, "\\s+")}(?:\\s+card)?\\b`, "i");
      if (pattern.test(output)) {
        output = output.replace(pattern, targetName);
        break;
      }
    }
  }
  return output;
}

export function replaceUnsafeChatOutput(env, provider, model, resultText, effectiveContext) {
  const outputRisk = analyzeServerChatOutputRisk(resultText);
  const sanitizedText = normalizeChatPriorityTargetNames(sanitizeChatCertaintyLanguage(resultText), effectiveContext);
  if (!outputRisk.blocked) {
    return prefixProtectedChatAnchors(sanitizedText, effectiveContext);
  }

  logChatOutputSafetyReplacement(env, provider, model, outputRisk);
  return buildServerTopicRiskRefusal(outputRisk, effectiveContext);
}

const BLOCKED_GATE_CHAT_BANNED_PATTERN =
  /\b(invest(?:ing|ment|ments)?|index[- ]funds?|market|401\s*\(?k\)?|roth|brokerage|ira|retirement\s+accounts?|mutual\s+funds?|etfs?|stock\s+market|stocks?)\b/i;

const BLOCKED_GATE_REWRITE_INSTRUCTION = `PREVIOUS DRAFT VIOLATED GATE.
Rewrite without ANY of these words or their family: investing, invest, index fund, market, 401k, Roth, brokerage, IRA, retirement, mutual fund, ETF, stock.
Answer what the user NEEDS based on their current financial priority. The topic they asked about is invisible in your response.`;

function extractBlockedGateCompactState(effectiveContext = {}) {
  const candidates = [
    effectiveContext?.financialBrief?.compactState,
    effectiveContext?.current?.parsed?.compactState,
    effectiveContext?.current?.parsed?.structured?.compactState,
    effectiveContext?.parsed?.compactState,
    effectiveContext?.compactState,
  ];
  return candidates.find((candidate) => candidate && typeof candidate === "object") || null;
}

function isBlockedInvestingGate(effectiveContext = {}) {
  return String(extractBlockedGateCompactState(effectiveContext)?.investing?.gate || "") === "blocked";
}

function hasBlockedGateChatLeak(text) {
  return BLOCKED_GATE_CHAT_BANNED_PATTERN.test(String(text || ""));
}

function formatCompactDollars(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return `$${Math.max(0, numeric).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function buildBlockedGateHardFallback(effectiveContext = {}) {
  const compactState = extractBlockedGateCompactState(effectiveContext) || {};
  const floor = compactState.floor || {};
  const income = compactState.income || {};
  const current = Number(floor.current);
  const target = Number(floor.starterTarget || floor.fullTarget);
  const monthlySurplus = Number(income.monthlySurplus);
  const targetText = formatCompactDollars(target) || "your emergency floor";
  const gap = Number.isFinite(target) && Number.isFinite(current) ? Math.max(0, target - current) : null;
  const surplusText = formatCompactDollars(monthlySurplus) || "your surplus";
  const timelineMonths =
    gap != null && Number.isFinite(monthlySurplus) && monthlySurplus > 0
      ? Math.max(1, Math.ceil(gap / monthlySurplus))
      : null;
  const timelineText = timelineMonths
    ? `You're about ${timelineMonths} month${timelineMonths === 1 ? "" : "s"} from that milestone.`
    : "That is the next checkpoint.";
  const destination = String(compactState.surplusTarget || "emergency savings")
    .replace(BLOCKED_GATE_CHAT_BANNED_PATTERN, "emergency savings")
    .trim() || "emergency savings";

  return `Your ${surplusText}/month surplus has one job right now: getting your emergency cushion to ${targetText}. ${timelineText} Automate ${surplusText}/month into a high-yield savings account labeled "Emergency" and protect it. With irregular or tight cash flow, that cushion is what keeps a slow month from turning into a crisis. Use ${destination} as the destination, hit ${targetText}, hold it for 30 days, and we'll re-audit your full picture from there.

Educational only — not professional financial, tax, or legal advice. Consult a licensed advisor before decisions.`;
}

function mergeProviderUsage(left, right) {
  const leftUsage = typeof left === "string"
    ? buildUsage()
    : buildUsage(left?.usage?.promptTokens, left?.usage?.completionTokens, left?.usage?.cachedPromptTokens);
  const rightUsage = typeof right === "string"
    ? buildUsage()
    : buildUsage(right?.usage?.promptTokens, right?.usage?.completionTokens, right?.usage?.cachedPromptTokens);
  return {
    usage: buildUsage(
      leftUsage.promptTokens + rightUsage.promptTokens,
      leftUsage.completionTokens + rightUsage.completionTokens,
      leftUsage.cachedPromptTokens + rightUsage.cachedPromptTokens
    ),
  };
}

export async function enforceBlockedGateChatOutput({
  env,
  handler,
  apiKey,
  effectiveSnapshot,
  resolvedSystemPrompt,
  effectiveHistory,
  resolvedModel,
  providerTimeoutMs,
  selectedProvider,
  promptCacheKey,
  effectiveContext,
  result,
  resultText,
}) {
  const exactRewardsFact = buildClosedSingleCardFactResponse(
    effectiveContext?.financialBrief,
    effectiveSnapshot,
  );
  if (exactRewardsFact) {
    return { result, resultText: exactRewardsFact, gateGuardStatus: "rewards-single-card-fact" };
  }
  if (shouldBlockRewardsComparison(effectiveContext?.financialBrief, effectiveSnapshot, resultText)) {
    return { result, resultText: buildClosedRewardsComparisonResponse(effectiveContext.financialBrief),
      gateGuardStatus: "rewards-comparison-closed" };
  }
  if (!isBlockedInvestingGate(effectiveContext)) {
    return { result, resultText, gateGuardStatus: "not-applicable" };
  }
  if (isInvestingGateAskAiIntent({ latestUserMessage: effectiveSnapshot }) && hasSubscriptionSavingsGuardrailFallbackText(resultText)) {
    workerLog(env, "error", "blocked-gate-chat-output", "Blocked-gate AskAI response was replaced by subscription-savings fallback. Emitting deterministic hard fallback.", {
      provider: selectedProvider,
      model: resolvedModel,
      status: "subscription_savings_fallback",
    });
    return {
      result,
      resultText: buildBlockedGateHardFallback(effectiveContext),
      gateGuardStatus: "subscription_savings_fallback",
    };
  }
  if (!hasBlockedGateChatLeak(resultText)) {
    workerLog(env, "debug", "blocked-gate-chat-output", "Blocked-gate AskAI response passed without rewrite.", {
      provider: selectedProvider,
      model: resolvedModel,
      status: "original_clean",
    });
    return { result, resultText, gateGuardStatus: "original_clean" };
  }

  workerLog(env, "warn", "blocked-gate-chat-output", "Blocked-gate AskAI response leaked gated topic. Regenerating once.", {
    provider: selectedProvider,
    model: resolvedModel,
    status: "regenerate_fired",
  });

  const retryResult = await handler(apiKey, {
    snapshot: effectiveSnapshot,
    systemPrompt: `${resolvedSystemPrompt}\n\n## Blocked Gate Rewrite\n${BLOCKED_GATE_REWRITE_INSTRUCTION}`,
    history: effectiveHistory,
    model: resolvedModel,
    stream: false,
    responseFormat: "text",
    promptCacheKey,
    timeoutMs: Math.min(providerTimeoutMs, 18_000),
  });
  const retryText = stripThoughtProcess(typeof retryResult === "string" ? retryResult : retryResult?.text || "");
  const combinedResult = mergeProviderUsage(result, retryResult);
  if (retryText.trim() && !hasBlockedGateChatLeak(retryText)) {
    workerLog(env, "warn", "blocked-gate-chat-output", "Blocked-gate AskAI rewrite succeeded.", {
      provider: selectedProvider,
      model: resolvedModel,
      status: "regenerate_clean",
    });
    return { result: combinedResult, resultText: retryText, gateGuardStatus: "regenerate_clean" };
  }

  workerLog(env, "error", "blocked-gate-chat-output", "Blocked-gate AskAI rewrite still leaked gated topic. Emitting deterministic hard fallback.", {
    provider: selectedProvider,
    model: resolvedModel,
    status: "hard_fallback",
  });
  return {
    result: combinedResult,
    resultText: buildBlockedGateHardFallback(effectiveContext),
    gateGuardStatus: "hard_fallback",
  };
}
