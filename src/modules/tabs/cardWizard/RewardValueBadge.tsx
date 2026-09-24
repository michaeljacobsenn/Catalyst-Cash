import { restrictedRewardProgram } from "../../restrictedRewardCurrencies.js";
import { Badge } from "../../ui.js";

// A ranked card's value badge: "<merchant> only" for a merchant-restricted reward, with "no cash value"
// unless the person values it; otherwise its cents-per-point valuation when that is not plain 1¢ cash.
export function RewardValueBadge({ currency, cpp }: { currency: string; cpp: number }) {
  const restricted = restrictedRewardProgram(currency);
  if (restricted) {
    return <Badge variant="amber" style={{ fontSize: 9, padding: "2px 6px" }}>{restricted.redeemableAt} only{Number(cpp) > 0 ? "" : " · no cash value"}</Badge>;
  }
  if (currency === "CASH" || cpp === 1.0) return null;
  return <Badge variant="gray" style={{ fontSize: 9, padding: "2px 6px" }}>{cpp}¢ / pt</Badge>;
}
