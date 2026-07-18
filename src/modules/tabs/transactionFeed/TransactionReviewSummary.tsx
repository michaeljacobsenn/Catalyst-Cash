import BrandMark from "../../components/BrandMark.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import { formatMoney } from "./helpers.js";
import type { TransactionRecord } from "./types.js";

interface TransactionReviewSummaryProps {
  transaction: TransactionRecord;
}

function formatReviewDate(value: string) {
  const iso = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = iso
    ? new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

export default function TransactionReviewSummary({ transaction }: TransactionReviewSummaryProps) {
  const privacyMode = usePrivacyMode();
  const merchantName = String(
    transaction.merchantName
      || transaction.merchantBrand
      || transaction.description
      || transaction.name
      || "Transaction"
  ).trim();
  const visualIdentifier = transaction.merchantBrand || transaction.merchantName || merchantName;
  const formattedAmount = formatMoney(Math.abs(Number(transaction.amount) || 0), Boolean(transaction.isCredit));
  const amount = privacyMode ? maskCurrencyText(formattedAmount) : formattedAmount;
  const date = formatReviewDate(transaction.date);
  const source = transaction.accountName || transaction.institution || "Current source";

  return (
    <div className="txn-review-summary" aria-label={`Reviewing ${merchantName}`}>
      <BrandMark
        identifier={visualIdentifier}
        kind="merchant"
        size="md"
        fallback={merchantName}
        domain={transaction.merchantWebsite}
        genericFallbackMode="bill"
        allowBrandGlyphs={false}
        style={{ width: 40, height: 40, minWidth: 40, minHeight: 40 }}
      />
      <span className="txn-review-summary-copy">
        <strong>{merchantName}</strong>
        <small>{date} · {source}</small>
      </span>
      <strong className="txn-review-summary-amount">{amount}</strong>
    </div>
  );
}
