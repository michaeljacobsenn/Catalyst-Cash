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
import {
  editorControlStyle,
  editorDateControlStyle,
  editorGroupStyle,
  editorRowStyle,
} from "./editorLayout";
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
  buttonStyle?: CSSProperties;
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

function formatDropdownLabel(value: string) {
  return String(value || "")
    .trim()
    .split(/([\s-]+)/)
    .map((part) => (/^[a-z]/i.test(part) ? `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}` : part))
    .join("");
}

export function IntervalDropdown({ interval, unit, onChange }: IntervalDropdownProps) {
  return (
    <div style={{ ...editorControlStyle, display: "grid", gridTemplateColumns: "minmax(0, 2fr) minmax(0, 3fr)", gap: 8 }}>
      <select
        value={interval}
        onChange={(event: ChangeEvent<HTMLSelectElement>) =>
          onChange({ interval: parseInt(event.target.value, 10), unit })
        }
        aria-label="Interval count"
        style={{
          width: "100%",
          minWidth: 0,
          padding: "10px 10px",
          borderRadius: 0,
          border: "none",
          borderBottom: `1px solid ${T.border.default}`,
          background: "transparent",
          color: T.text.primary,
          fontSize: 13,
          textAlign: "right",
          textAlignLast: "right",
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
          width: "100%",
          minWidth: 0,
          padding: "10px 10px",
          borderRadius: 0,
          border: "none",
          borderBottom: `1px solid ${T.border.default}`,
          background: "transparent",
          color: T.text.primary,
          fontSize: 13,
          textAlign: "right",
          textAlignLast: "right",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          overflow: "hidden",
        }}
      >
        <option value="days">{interval === 1 ? "Day" : "Days"}</option>
        <option value="weeks">{interval === 1 ? "Week" : "Weeks"}</option>
        <option value="months">{interval === 1 ? "Month" : "Months"}</option>
        <option value="years">{interval === 1 ? "Year" : "Years"}</option>
        <option value="one-time">One-Time</option>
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
      buttonStyle={{ textAlign: "right" }}
    />
  );
}

export function RenewalDetailsFields({
  value,
  onChange,
  formInputStyle,
  categorySelectOptions,
}: Omit<SharedRenewalEditorProps, "cards" | "bankAccounts">) {
  const categoryLabel = value.category
    ? categorySelectOptions.find((option) => option.value === value.category)?.label || formatDropdownLabel(value.category)
    : "";
  const fieldShellStyle: CSSProperties = {
    ...editorControlStyle,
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
    textAlign: "right",
    minHeight: 0,
    borderRadius: 0,
    boxShadow: "none",
    background: "transparent",
  };

  return (
    <FormGroup style={editorGroupStyle}>
      <FormRow label="Expense" style={editorRowStyle}>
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
      <FormRow label="Cost per cycle" style={editorRowStyle}>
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
      <FormRow label="Category" isLast style={editorRowStyle}>
        <div style={editorControlStyle}>
          <SearchableSelect
            value={value.category || ""}
            onChange={(nextValue) => onChange({ category: nextValue })}
            placeholder="Auto from name"
            options={categorySelectOptions}
            displayValue={categoryLabel}
            buttonStyle={{ textAlign: "right" }}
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
    <FormGroup style={editorGroupStyle}>
      <FormRow label="Cycle" style={editorRowStyle}>
        <div style={{ ...editorControlStyle, display: "flex", justifyContent: "flex-end" }}>
          <IntervalDropdown
            interval={value.interval}
            unit={value.intervalUnit}
            onChange={({ interval, unit }) => onChange({ interval, intervalUnit: unit })}
          />
        </div>
      </FormRow>
      <FormRow label={isOneTime ? "Date" : "Next Due Date"} style={editorRowStyle}>
        <DatePickerField
          value={value.nextDue}
          onChange={(nextDue) => onChange({ nextDue })}
          placeholder={isOneTime ? "Select date" : "Select due date"}
          ariaLabel={isOneTime ? "Expense date" : "Next due date"}
          title={isOneTime ? "Select expense date" : "Select next due date"}
          style={{
            ...formInputStyle,
            ...editorDateControlStyle,
            fontFamily: T.font.sans,
            color: value.nextDue ? T.text.primary : T.text.muted,
          }}
        />
      </FormRow>
      {!isOneTime ? (
        <>
          <FormRow label="Subscribed since" style={editorRowStyle}>
            <DatePickerField
              value={value.startedAt}
              onChange={(startedAt) => onChange({ startedAt })}
              placeholder="Select start date"
              ariaLabel="Subscribed since"
              title="Select subscription start date"
              style={{
                ...formInputStyle,
                ...editorDateControlStyle,
                fontFamily: T.font.sans,
                color: value.startedAt ? T.text.primary : T.text.muted,
              }}
            />
          </FormRow>
          <FormRow label="Free trial" style={editorRowStyle}>
            <button
              type="button"
              role="switch"
              aria-checked={value.freeTrial}
              aria-label="Free trial"
              onClick={() => onChange({
                freeTrial: !value.freeTrial,
                ...(!value.freeTrial ? { introPrice: "0" } : {}),
              })}
              style={{
                ...editorControlStyle,
                minHeight: 36,
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 9,
                border: 0,
                background: "transparent",
                color: value.freeTrial ? T.accent.primary : T.text.secondary,
                fontSize: 12,
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 34,
                  height: 20,
                  padding: 2,
                  borderRadius: 999,
                  border: `1px solid ${value.freeTrial ? T.accent.primary : T.border.default}`,
                  background: value.freeTrial ? `${T.accent.primary}24` : T.bg.surface,
                  display: "flex",
                  justifyContent: value.freeTrial ? "flex-end" : "flex-start",
                  flexShrink: 0,
                }}
              >
                <span style={{ width: 14, height: 14, borderRadius: 999, background: value.freeTrial ? T.accent.primary : T.text.dim }} />
              </span>
              $0 intro
            </button>
          </FormRow>
          <FormRow label="Intro price" style={editorRowStyle}>
            <div style={{ ...editorControlStyle, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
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
                  flex: "0 1 120px",
                  maxWidth: 120,
                  textAlign: "right",
                  color: value.introPrice ? T.text.primary : T.text.muted,
                }}
              />
            </div>
          </FormRow>
          <FormRow label="Intro ends" style={editorRowStyle}>
            <DatePickerField
              value={value.introEndsAt}
              onChange={(introEndsAt) => onChange({ introEndsAt })}
              placeholder="Select end date"
              ariaLabel="Intro ends"
              title="Select intro end date"
              style={{
                ...formInputStyle,
                ...editorDateControlStyle,
                fontFamily: T.font.sans,
                color: value.introEndsAt ? T.text.primary : T.text.muted,
              }}
            />
          </FormRow>
          <FormRow label="Intro cycles" isLast style={editorRowStyle}>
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
                ...editorControlStyle,
                textAlign: "right",
                color: value.introCycles ? T.text.primary : T.text.muted,
              }}
            />
          </FormRow>
        </>
      ) : (
        <FormRow label="First charged" isLast style={editorRowStyle}>
          <DatePickerField
            value={value.startedAt}
            onChange={(startedAt) => onChange({ startedAt })}
            placeholder="Optional"
            ariaLabel="First charged"
            title="Select first charged date"
            style={{
              ...formInputStyle,
              ...editorDateControlStyle,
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
    <FormGroup style={editorGroupStyle}>
      <FormRow label="Payment Method" style={editorRowStyle}>
        <div style={editorControlStyle}>
          <PaymentMethodSelect
            value={value}
            onChange={onChange}
            cards={cards}
            bankAccounts={bankAccounts}
          />
        </div>
      </FormRow>
      <FormRow label="Notes" isLast style={editorRowStyle}>
        <input
          value={value.source || ""}
          onChange={(event) => onChange({ source: event.target.value })}
          placeholder="Optional"
          aria-label="Notes"
          style={{ ...formInputStyle, ...editorControlStyle, textAlign: "right" }}
        />
      </FormRow>
    </FormGroup>
  );
}
