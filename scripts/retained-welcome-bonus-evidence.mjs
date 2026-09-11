import crypto from "node:crypto";
import { normalizeEvidenceText } from "./catalog-rewards-evidence-audit.mjs";

const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const occurrence = (text, token) => new RegExp(`(^|[^a-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(text);
const formattedNumber = (value) => Number(value).toLocaleString("en-US");

function identityNames(bonus) {
  const names = [bonus.cardName];
  for (const matcher of bonus.cardMatchers || []) names.push(...(matcher.names || []));
  return [...new Set(names.map(normalizeEvidenceText).filter(Boolean))];
}

function hasWindow(text, days) {
  if (days === 0) return true;
  if (occurrence(text, String(days)) && /\b(?:day|days)\b/.test(text)) return true;
  return days % 30 === 0
    && occurrence(text, String(days / 30))
    && /\b(?:month|months)\b/.test(text);
}

function hasRewardCurrency(text, bonus) {
  if (bonus.rewardCurrency === "CASH") {
    return bonus.instantOffer === true ? /\bgift card\b/.test(text) : /\b(?:cash rewards?|statement credit)\b/.test(text);
  }
  if (bonus.rewardCurrency === "AVIOS") return /\bavios\b/.test(text);
  if (bonus.rewardCurrency === "CHOICE_POINTS") return /\b(?:bonus|choice privileges) points\b/.test(text);
  if (bonus.rewardCurrency === "WYNDHAM") return /\b(?:bonus|wyndham rewards) points\b/.test(text);
  return /\bpoints\b/.test(text);
}

export function classifyRetainedWelcomeBonus({ bonus, capture, evidenceBlockIndex, identityEvidenceBlockIndex = evidenceBlockIndex, offerProductPhrase = null }) {
  if (!bonus || !capture || !Array.isArray(capture.blocks)) throw new Error("invalid retained bonus input");
  const block = capture.blocks[evidenceBlockIndex];
  const identityBlock = capture.blocks[identityEvidenceBlockIndex];
  if (!block || typeof block.text !== "string" || !identityBlock || typeof identityBlock.text !== "string") throw new Error("unknown retained evidence block");
  const text = normalizeEvidenceText(block.text);
  const identityText = normalizeEvidenceText(identityBlock.text);
  const matchedIdentity = identityNames(bonus).find((name) => occurrence(identityText, name)) || null;
  const normalizedOfferProductPhrase = normalizeEvidenceText(offerProductPhrase || "");
  const offerIdentityBound = identityEvidenceBlockIndex === evidenceBlockIndex
    ? Boolean(matchedIdentity)
    : normalizedOfferProductPhrase.length > 3 && occurrence(text, normalizedOfferProductPhrase);
  const rewardToken = bonus.rewardCurrency === "CASH"
    ? `$${formattedNumber(bonus.rewardAmount)}`
    : formattedNumber(bonus.rewardAmount);
  const spendToken = `$${formattedNumber(bonus.spendRequired)}`;
  const hasReward = text.includes(rewardToken) && hasRewardCurrency(text, bonus);
  const hasSpend = bonus.spendRequired === 0
    ? bonus.instantOffer === true && /\b(?:on|upon) approval\b/.test(text)
    : text.includes(spendToken) && /\b(?:spend|spending|purchases)\b/.test(text);
  const hasSpendWindow = hasWindow(text, bonus.spendWindowDays);
  const supported = Boolean(matchedIdentity && offerIdentityBound && hasReward && hasSpend && hasSpendWindow);
  return {
    bonusId: bonus.id,
    cardName: bonus.cardName,
    source: bonus.source,
    supported,
    reason: supported
      ? "EXACT_PRODUCT_OFFER_RELATION_PROVED"
      : !matchedIdentity || !offerIdentityBound
        ? "PRODUCT_IDENTITY_MISSING"
        : !hasReward
          ? "REWARD_AMOUNT_OR_CURRENCY_MISSING"
          : !hasSpend
            ? "SPEND_OR_INSTANT_CONDITION_MISSING"
            : "SPEND_WINDOW_MISSING",
    matchedIdentity,
    evidenceBlockIndex,
    identityEvidenceBlockIndex,
    offerProductPhrase: normalizedOfferProductPhrase || null,
    evidenceBlockHash: hash(text),
    captureHash: hash(normalizeEvidenceText(capture.text || "")),
  };
}

export function classifyRetainedWelcomeBonusDebt({
  bonus,
  capture,
  reason,
  decisiveBlockIndexes,
  requiredPhrases = [],
  forbiddenPhrases = [],
}) {
  if (!bonus || !capture || !Array.isArray(capture.blocks) || typeof reason !== "string" || !reason || !Array.isArray(decisiveBlockIndexes) || decisiveBlockIndexes.length === 0) throw new Error("invalid retained bonus debt profile");
  const text = normalizeEvidenceText(capture.text || "");
  const blocks = decisiveBlockIndexes.map((index) => {
    const block = capture.blocks[index];
    if (!Number.isInteger(index) || !block || typeof block.text !== "string") throw new Error("unknown retained bonus debt block");
    return normalizeEvidenceText(block.text);
  });
  const normalizedRequired = requiredPhrases.map(normalizeEvidenceText);
  const normalizedForbidden = forbiddenPhrases.map(normalizeEvidenceText);
  if (normalizedRequired.some((phrase) => phrase.length < 3 || !text.includes(phrase))) throw new Error(`retained bonus debt marker missing for ${bonus.id}`);
  if (normalizedForbidden.some((phrase) => phrase.length < 3 || text.includes(phrase))) throw new Error(`retained bonus debt refusal contradicted for ${bonus.id}`);
  return {
    bonusId: bonus.id,
    cardName: bonus.cardName,
    source: bonus.source,
    supported: false,
    reason,
    captureHash: hash(text),
    decisiveEvidence: {
      blockIndexes: decisiveBlockIndexes,
      blockHashes: blocks.map(hash),
      requiredPhrases: normalizedRequired,
      forbiddenPhrases: normalizedForbidden,
    },
  };
}
