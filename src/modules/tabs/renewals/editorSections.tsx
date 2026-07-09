import type { CSSProperties, ChangeEvent, ReactNode } from "react";

import type { BankAccount, Card as PortfolioCard } from "../../../types/index.js";

import { buildCardSelectionGroups } from "../../cards.js";
import { T } from "../../constants.js";
import DatePickerField from "../../DatePickerField.js";
import {
  getBankAccountLabel,
  getRenewalPaymentOptionValue,
  parseRenewalPaymentOptionValue,
  resolveRenewalPaymentState,
} from "../../renewalPaymentSources.js";
import SearchableSelectBase from "../../SearchableSelect.js";
import { FormGroup, FormRow } from "../../ui.js";
import {
  DAY_OPTIONS,
  MONTH_OPTIONS,
  WEEK_OPTIONS,
  YEAR_OPTIONS,
} from "./helpers";
import type { RenewalDraftState } from "./model";

interface SearchableOption {
  value: string;
  label: string;
  group?: string;
}

interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  options?: SearchableOption[];
  style?: CSSProperties;
  maxHeight?: number;
  displayValue?: string;
}

interface SharedRenewalEditorProps {
  value: RenewalDraftState;
  onChange: (patch: Partial<RenewalDraftState>) => void;
  cards: PortfolioCard[];
  bankAccounts: BankAccount[];
  formInputStyle: CSSProperties;
  categorySelectOptions: SearchableOption[];
}

interface IntervalDropdownProps {
  interval: number;
  unit: string;
  onChange: (value: { interval: number; unit: string }) => void;
}

const SearchableSelect = SearchableSelectBase as unknown as (props: SearchableSelectProps) => ReactNode;

export function IntervalDropdown({ interval, unit, onChange }: IntervalDropdownProps) {
  return (
    <div style={{ display: "flex", gap: 6, flex: 1 }}>
      <select
        value={interval}
        onChange={(event: ChangeEvent<HTMLSelectElement>) =>
          onChange({ interval: parseInt(event.target.value, 10), unit })
        }
        aria-label="Interval count"
        style={{
          flex: 0.4,
          padding: "10px 10px",
          borderRadius: 0,
          border: "none",
          borderBottom: `1px solid ${T.border.default}`,
          background: "transparent",
          color: T.text.primary,
          fontSize: 13,
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          overflow: "hidden",
        }}
      >
        {(unit === "days"
          ? DAY_OPTIONS
          : unit === "weeks"
            ? WEEK_OPTIONS
            : unit === "months"
              ? MONTH_OPTIONS
              : YEAR_OPTIONS
        ).map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <select
        value={unit}
        onChange={(event: ChangeEvent<HTMLSelectElement>) =>
          onChange({ interval, unit: event.target.value })
        }
        aria-label="Interval unit"
        style={{
          flex: 0.6,
          padding: "10px 10px",
          borderRadius: 0,
          border: "none",
          borderBottom: `1px solid ${T.border.default}`,
          background: "transparent",
          color: T.text.primary,
          fontSize: 13,
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          overflow: "hidden",
        }}
      >
        <option value="days">{interval === 1 ? "day" : "days"}</option>
        <option value="weeks">{interval === 1 ? "week" : "weeks"}</option>
        <option value="months">{interval === 1 ? "month" : "months"}</option>
        <option value="years">{interval === 1 ? "year" : "years"}</option>
        <option value="one-time">one-time</option>
      </select>
    </div>
  );
}

export function PaymentMethodSelect({
  value,
  onChange,
  cards = [],
  bankAccounts = [],
}: {
  value: RenewalDraftState;
  onChange: (patch: Partial<RenewalDraftState>) => void;
  cards: PortfolioCard[];
  bankAccounts: BankAccount[];
}) {
  const cardGroups = buildCardSelectionGroups(cards) as Array<{ label: string; cards: PortfolioCard[] }>;

  const bankGroups: Record<string, BankAccount[]> = {};
  bankAccounts.forEach((account) => {
    const accountId = String(account?.id || "").trim();
    if (!accountId) return;

    const group = `Banks · ${account.bank || "Linked"}`;
    (bankGroups[group] = bankGroups[group] || []).push(account);
  });

  const options: SearchableOption[] = [
    ...Object.entries(bankGroups).flatMap(([group, accounts]) =>
      accounts.map((account) => ({
        value: `bank:${String(account.id || "").trim()}`,
        label: getBankAccountLabel(bankAccounts, account),
        group,
      }))
    ),
    ...cardGroups.flatMap((group) =>
      group.cards
        .map((card) => {
          const cardId = String(card?.id || "").trim();
          if (!cardId) return null;
          return {
            value: `card:${cardId}`,
            label: resolveRenewalPaymentState({ chargedToType: "card", chargedToId: cardId }, cards, []).chargedTo,
            group: `Cards · ${group.label}`,
          };
        })
        .filter(Boolean) as SearchableOption[]
    ),
  ].filter((option) => option.value && option.label);

  const selectedValue = getRenewalPaymentOptionValue(value);
  const displayValue = options.find((option) => option.value === selectedValue)?.label || "";

  return (
    <SearchableSelect
      value={selectedValue}
      onChange={(nextValue) => onChange(parseRenewalPaymentOptionValue(nextValue, cards, bankAccounts))}
      placeholder="Payment method…"
      options={options}
      displayValue={displayValue}
    />
  );
}

export function RenewalDetailsFields({
  value,
  onChange,
  formInputStyle,
  categorySelectOptions,
}: Omit<SharedRenewalEditorProps, "cards" | "bankAccounts">) {
  const categoryLabel =
    value.category ? categorySelectOptions.find((option) => option.value === value.category)?.label || "" : "";
  const fieldShellStyle: CSSProperties = {
    flex: 1,
    display: "flex",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
    minHeight: 44,
    padding: "0 0 0 2px",
    borderRadius: 0,
    border: "none",
    borderBottom: `1px solid ${T.border.subtle}`,
    background: "transparent",
    boxShadow: "none",
  };
  const embeddedInputStyle: CSSProperties = {
    ...formInputStyle,
    padding: 0,
    minHeight: 0,
    borderRadius: 0,
    boxShadow: "none",
    background: "transparent",
  };

  return (
    <FormGroup>
      <FormRow label="Expense">
        <div style={fieldShellStyle}>
          <input
            data-unstyled="true"
            value={value.name}
            onChange={(event) => onChange({ name: event.target.value })}
            placeholder="Internet, Netflix, Rent"
            aria-label="Expense name"
            style={embeddedInputStyle}
          />
        </div>
      </FormRow>
      <FormRow label="Cost per cycle">
        <div style={fieldShellStyle}>
          <span
            aria-hidden="true"
            style={{
              color: T.text.muted,
              fontSize: 14,
              fontWeight: 800,
              lineHeight: 1,
              flexShrink: 0,
            }}
          >
            $
          </span>
          <input
            data-unstyled="true"
            type="text"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            enterKeyHint="done"
            value={value.amount}
            onChange={(event) => onChange({ amount: event.target.value })}
            placeholder="0.00"
            aria-label="Cost per cycle"
            style={embeddedInputStyle}
          />
        </div>
      </FormRow>
      <FormRow label="Category" isLast>
        <div style={{ width: "100%", maxWidth: 160 }}>
          <SearchableSelect
            value={value.category || ""}
            onChange={(nextValue) => onChange({ category: nextValue })}
            placeholder="Auto from name"
            options={categorySelectOptions}
            displayValue={categoryLabel}
          />
        </div>
      </FormRow>
    </FormGroup>
  );
}

export function RenewalScheduleFields({
  value,
  onChange,
  formInputStyle,
}: Pick<SharedRenewalEditorProps, "value" | "onChange" | "formInputStyle">) {
  const isOneTime = value.intervalUnit === "one-time";
  return (
    <FormGroup>
      <FormRow label="Cycle">
        <div style={{ display: "flex", justifyContent: "flex-end", flex: 1 }}>
          <IntervalDropdown
            interval={value.interval}
            unit={value.intervalUnit}
            onChange={({ interval, unit }) => onChange({ interval, intervalUnit: unit })}
          />
        </div>
      </FormRow>
      <FormRow label={isOneTime ? "Date" : "Next Due Date"}>
        <DatePickerField
          value={value.nextDue}
          onChange={(nextDue) => onChange({ nextDue })}
          placeholder={isOneTime ? "Select date" : "Select due date"}
          ariaLabel={isOneTime ? "Expense date" : "Next due date"}
          title={isOneTime ? "Select expense date" : "Select next due date"}
          style={{
            ...formInputStyle,
            fontFamily: T.font.sans,
            color: value.nextDue ? T.text.primary : T.text.muted,
          }}
        />
      </FormRow>
      {!isOneTime ? (
        <>
          <FormRow label="Subscribed since">
            <DatePickerField
              value={value.startedAt}
              onChange={(startedAt) => onChange({ startedAt })}
              placeholder="Select start date"
              ariaLabel="Subscribed since"
              title="Select subscription start date"
              style={{
                ...formInputStyle,
                fontFamily: T.font.sans,
                color: value.startedAt ? T.text.primary : T.text.muted,
              }}
            />
          </FormRow>
          <FormRow label="Free trial">
            <label style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, width: "100%", color: T.text.secondary, fontSize: 12, fontWeight: 800 }}>
              <input
                type="checkbox"
                checked={value.freeTrial}
                onChange={(event) => onChange({
                  freeTrial: event.target.checked,
                  ...(event.target.checked ? { introPrice: "0" } : {}),
                })}
                aria-label="Free trial"
              />
              $0 intro
            </label>
          </FormRow>
          <FormRow label="Intro price">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, width: "100%" }}>
              <span aria-hidden="true" style={{ color: T.text.muted, fontSize: 13, fontWeight: 800 }}>$</span>
              <input
                data-unstyled="true"
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                value={value.introPrice}
                onChange={(event) => onChange({ introPrice: event.target.value })}
                placeholder="0.00"
                aria-label="Intro price"
                style={{
                  ...formInputStyle,
                  maxWidth: 120,
                  textAlign: "right",
                  color: value.introPrice ? T.text.primary : T.text.muted,
                }}
              />
            </div>
          </FormRow>
          <FormRow label="Intro ends">
            <DatePickerField
              value={value.introEndsAt}
              onChange={(introEndsAt) => onChange({ introEndsAt })}
              placeholder="Select end date"
              ariaLabel="Intro ends"
              title="Select intro end date"
              style={{
                ...formInputStyle,
                fontFamily: T.font.sans,
                color: value.introEndsAt ? T.text.primary : T.text.muted,
              }}
            />
          </FormRow>
          <FormRow label="Intro cycles" isLast>
            <input
              data-unstyled="true"
              type="number"
              min="0"
              inputMode="numeric"
              value={value.introCycles}
              onChange={(event) => onChange({ introCycles: event.target.value })}
              placeholder="Optional"
              aria-label="Intro cycles"
              style={{
                ...formInputStyle,
                maxWidth: 120,
                textAlign: "right",
                color: value.introCycles ? T.text.primary : T.text.muted,
              }}
            />
          </FormRow>
        </>
      ) : (
        <FormRow label="First charged" isLast>
          <DatePickerField
            value={value.startedAt}
            onChange={(startedAt) => onChange({ startedAt })}
            placeholder="Optional"
            ariaLabel="First charged"
            title="Select first charged date"
            style={{
              ...formInputStyle,
              fontFamily: T.font.sans,
              color: value.startedAt ? T.text.primary : T.text.muted,
            }}
          />
        </FormRow>
      )}
    </FormGroup>
  );
}

export function RenewalPaymentFields({
  value,
  onChange,
  cards,
  bankAccounts,
  formInputStyle,
}: Pick<SharedRenewalEditorProps, "value" | "onChange" | "cards" | "bankAccounts" | "formInputStyle">) {
  return (
    <FormGroup>
      <FormRow label="Payment Method">
        <div style={{ width: "100%", maxWidth: 320 }}>
          <PaymentMethodSelect
            value={value}
            onChange={onChange}
            cards={cards}
            bankAccounts={bankAccounts}
          />
        </div>
      </FormRow>
      <FormRow label="Notes" isLast>
        <input
          value={value.source || ""}
          onChange={(event) => onChange({ source: event.target.value })}
          placeholder="Optional"
          aria-label="Notes"
          style={{ ...formInputStyle, paddingLeft: 12 }}
        />
      </FormRow>
    </FormGroup>
  );
}
