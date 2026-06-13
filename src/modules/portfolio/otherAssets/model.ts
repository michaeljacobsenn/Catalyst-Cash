import type { NonCardDebt, OtherAsset } from "../../../types/index.js";
import { getDebtSourceId, getOtherAssetSourceId } from "../../assetSourceIds.js";

export const OTHER_ASSET_TYPE_OPTIONS = [
  "Real estate",
  "Vehicle",
  "Collectible",
  "Business",
  "Crypto wallet",
  "Other",
] as const;

export function getCountedOtherAssetTotal(assets: OtherAsset[] = [], excludedIds: Iterable<string> = []) {
  const excluded = new Set(excludedIds);
  return assets.reduce((sum, asset, index) => {
    if (excluded.has(getOtherAssetSourceId(asset, index))) return sum;
    return sum + Math.max(0, Number(asset?.value) || 0);
  }, 0);
}

export function getExcludedOtherAssetCount(assets: OtherAsset[] = [], excludedIds: Iterable<string> = []) {
  const excluded = new Set(excludedIds);
  return assets.filter((asset, index) => excluded.has(getOtherAssetSourceId(asset, index))).length;
}

export function getCountedDebtBalanceTotal(debts: NonCardDebt[] = [], excludedIds: Iterable<string> = []) {
  const excluded = new Set(excludedIds);
  return debts.reduce((sum, debt, index) => {
    if (excluded.has(getDebtSourceId(debt, index))) return sum;
    return sum + Math.max(0, Number(debt?.balance) || 0);
  }, 0);
}

export function getExcludedDebtCount(debts: NonCardDebt[] = [], excludedIds: Iterable<string> = []) {
  const excluded = new Set(excludedIds);
  return debts.filter((debt, index) => excluded.has(getDebtSourceId(debt, index))).length;
}

export function getLinkedAssetDebtEquity(asset: OtherAsset, linkedDebt?: NonCardDebt | null) {
  if (!linkedDebt) return null;
  return (Number(asset?.value) || 0) - (Number(linkedDebt?.balance) || 0);
}

export function setAssetLiquidityExclusion(excludedIds: string[] = [], sourceId: string, liquid: boolean) {
  const excluded = new Set(excludedIds);
  if (liquid) excluded.delete(sourceId);
  else excluded.add(sourceId);
  return [...excluded];
}

export interface DebtEditFormValues {
  name: string;
  type: string;
  balance: string;
  apr: string;
  minPayment: string;
  linkedAssetId: string;
  originalCreditor: string;
  collectionAgency: string;
  collectionStatus: string;
}

export type DebtEditPatch = Pick<
  NonCardDebt,
  "name" | "type" | "balance" | "apr" | "minPayment" | "linkedAssetId" | "originalCreditor" | "collectionAgency" | "collectionStatus"
>;

export function buildDebtEditPatch(form: DebtEditFormValues, isCollectionType: boolean): DebtEditPatch {
  return {
    name: form.name,
    type: form.type,
    balance: parseFloat(form.balance) || 0,
    apr: parseFloat(form.apr) || 0,
    minPayment: parseFloat(form.minPayment) || 0,
    linkedAssetId: form.linkedAssetId || null,
    originalCreditor: isCollectionType ? form.originalCreditor.trim() : "",
    collectionAgency: isCollectionType ? form.collectionAgency.trim() : "",
    collectionStatus: isCollectionType ? form.collectionStatus : "",
  };
}
