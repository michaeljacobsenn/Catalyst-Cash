import { useEffect, useMemo, useRef, useState } from "react";
import type { NonCardDebt } from "../../../types/index.js";
import { T } from "../../constants.js";
import { LineChart, Pencil, Plus, Trash2 } from "../../icons.js";
import {
  currencySymbol,
  NavRow,
  WizardActionContent,
  WizardChoiceTile,
  WizardSection,
  WizField,
  WizFieldRow,
  WizFieldStack,
  WizInput,
  WizBtn,
  WizSelect,
} from "./primitives.js";
import "./PageDebts.css";

interface PageDebtsProps {
  debts: NonCardDebt[];
  onDebtsChange: (debts: NonCardDebt[]) => void;
  creditScore: string;
  currencyCode: string;
  onCreditScoreChange: (value: string) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}
const debtTypes = [
  { value: "student", label: "Student loan" },
  { value: "auto", label: "Auto loan" },
  { value: "personal", label: "Personal loan" },
  { value: "collections", label: "Collections" },
  { value: "other", label: "Other" },
];

function newDebt(): NonCardDebt {
  const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `setup-debt-${Date.now()}`;
  return { id, name: "", balance: 0, apr: 0, minPayment: 0, type: "other" };
}

function numericInput(value: string) {
  const parsed = Number(String(value || "").replace(/,/g, "."));
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function hasPayoffDetails(debt: NonCardDebt): boolean {
  return Boolean(Number(debt.apr) > 0 || Number(debt.minPayment) > 0 || Number(debt.minimum) > 0);
}

export function PageDebts({
  debts,
  onDebtsChange,
  creditScore,
  currencyCode,
  onCreditScoreChange,
  onNext,
  onBack,
  onSkip,
}: PageDebtsProps) {
  const currency = currencySymbol(currencyCode);
  const rows = debts;
  const [estimateDetailIds, setEstimateDetailIds] = useState<Set<string>>(
    () => new Set(debts.filter(hasPayoffDetails).map((debt) => String(debt.id)))
  );
  const [editingDebtId, setEditingDebtId] = useState<string | null>(null);
  const [recentlyRemoved, setRecentlyRemoved] = useState<{ debt: NonCardDebt; index: number } | null>(null);
  const [restoredDebtId, setRestoredDebtId] = useState<string | null>(null);
  const restoredDebtButtonRef = useRef<HTMLButtonElement | null>(null);
  const hasIncompleteDebt = rows.some((debt) => Number(debt.balance) <= 0);
  const normalizedCreditScore = creditScore.trim();
  const parsedCreditScore = Number(normalizedCreditScore);
  const creditScoreInvalid = normalizedCreditScore.length > 0 && (
    !/^\d{3}$/.test(normalizedCreditScore) ||
    !Number.isInteger(parsedCreditScore) ||
    parsedCreditScore < 300 ||
    parsedCreditScore > 850
  );
  useEffect(() => {
    if (!restoredDebtId || !restoredDebtButtonRef.current) return;
    restoredDebtButtonRef.current.focus();
    setRestoredDebtId(null);
  }, [restoredDebtId, rows]);
  const moneyFormatter = useMemo(() => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: currencyCode || "USD",
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });
    } catch {
      return null;
    }
  }, [currencyCode]);
  const updateDebt = (index: number, patch: Partial<NonCardDebt>) => {
    const next = [...rows];
    next[index] = { ...next[index], ...patch } as NonCardDebt;
    onDebtsChange(next);
  };
  const removeDebt = (index: number) => {
    const debt = rows[index];
    if (!debt) return;
    const debtId = String(debt.id || index);
    onDebtsChange(rows.filter((_, rowIndex) => rowIndex !== index));
    setEditingDebtId((current) => current === debtId ? null : current);
    setRecentlyRemoved({ debt, index });
  };
  const undoDebtRemoval = () => {
    if (!recentlyRemoved) return;
    const next = [...rows];
    next.splice(Math.min(recentlyRemoved.index, next.length), 0, recentlyRemoved.debt);
    setRestoredDebtId(String(recentlyRemoved.debt.id || recentlyRemoved.index));
    onDebtsChange(next);
    setRecentlyRemoved(null);
  };
  const expandEstimate = (debt: NonCardDebt, index: number) => {
    const debtId = String(debt.id || index);
    setEstimateDetailIds((current) => new Set(current).add(debtId));
  };
  const addDebt = () => {
    const debt = newDebt();
    onDebtsChange([...rows, debt]);
    setEditingDebtId(String(debt.id));
  };
  const skipDebts = () => {
    if (hasIncompleteDebt) {
      onDebtsChange(rows.filter((debt) => Number(debt.balance) > 0));
      setEditingDebtId(null);
    }
    onSkip();
  };

  return (
    <div>
      {rows.length === 0 ? (
        <p style={{ margin: "0 0 14px", fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          Start with a debt type and balance. Payoff details can be added when you want a sharper estimate.
        </p>
      ) : (
        <WizFieldStack>
          {rows.map((debt, index) => {
            const debtId = String(debt.id || index);
            const editing = editingDebtId === debtId;
            const showEstimateDetails = estimateDetailIds.has(debtId) || hasPayoffDetails(debt);
            const typeLabel = debtTypes.find((option) => option.value === debt.type)?.label || "Other debt";
            const balance = Number(debt.balance) || 0;
            const debtName = debt.name || typeLabel;
            const formattedBalance = balance > 0
              ? moneyFormatter?.format(balance) || `${currency}${balance.toLocaleString()}`
              : "Not added";
            const summary = [
              debt.name ? typeLabel : "",
              `Balance: ${formattedBalance}`,
              Number(debt.apr) > 0 ? `${Number(debt.apr)}% APR` : "",
            ].filter(Boolean).join(" | ");

            if (!editing) {
              return (
                <div
                  key={debtId}
                  data-saved-debt-row="true"
                  role="group"
                  aria-label={`${debtName} debt`}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) 48px",
                    alignItems: "stretch",
                    minWidth: 0,
                    overflow: "hidden",
                    border: `1px solid ${T.border.default}`,
                    borderRadius: 14,
                    background: T.bg.card,
                  }}
                >
                  <button
                    type="button"
                    ref={restoredDebtId === debtId ? restoredDebtButtonRef : undefined}
                    className="wiz-tap setup-debt-edit-target"
                    aria-label={`Edit ${debtName}. ${summary}`}
                    onClick={() => setEditingDebtId(debtId)}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "36px minmax(0, 1fr) auto",
                      alignItems: "center",
                      gap: 10,
                      minWidth: 0,
                      minHeight: 72,
                      padding: "11px 12px",
                      border: "none",
                      background: "transparent",
                      color: T.text.primary,
                      textAlign: "left",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        display: "grid",
                        width: 36,
                        height: 36,
                        borderRadius: 11,
                        placeItems: "center",
                        background: T.accent.primaryDim,
                        color: T.accent.primary,
                      }}
                    >
                      <LineChart size={17} strokeWidth={2.2} />
                    </span>
                    <span style={{ minWidth: 0 }}>
                      <span
                        style={{
                          display: "block",
                          color: T.text.primary,
                          fontSize: 13.5,
                          fontWeight: 820,
                          lineHeight: 1.3,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {debtName}
                      </span>
                      <span
                        style={{
                          display: "block",
                          marginTop: 3,
                          color: T.text.secondary,
                          fontSize: 11.5,
                          lineHeight: 1.4,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {summary}
                      </span>
                    </span>
                    <span
                      className="setup-debt-edit-affordance"
                      aria-hidden="true"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        alignSelf: "center",
                        gap: 5,
                        color: T.text.secondary,
                        fontSize: 11,
                        fontWeight: 760,
                      }}
                    >
                      <span>Edit</span>
                      <Pencil size={13} strokeWidth={2.2} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="wiz-tap"
                    aria-label={`Remove ${debtName}`}
                    onClick={() => removeDebt(index)}
                    style={{
                      display: "grid",
                      width: 48,
                      minWidth: 48,
                      minHeight: 48,
                      padding: 0,
                      border: "none",
                      borderLeft: `1px solid ${T.border.subtle}`,
                      background: "transparent",
                      color: T.text.dim,
                      placeItems: "center",
                      cursor: "pointer",
                    }}
                  >
                    <Trash2 aria-hidden="true" size={15} strokeWidth={2.1} />
                  </button>
                </div>
              );
            }

            return (
              <WizardSection
                key={debtId}
                nested
                style={{ borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 16, marginBottom: 0 }}
              >
                <WizFieldStack>
                  <WizField label="Name" hint="Optional label to make this debt easy to recognize">
                    <WizInput
                      value={debt.name || ""}
                      onChange={(value) => updateDebt(index, { name: value.slice(0, 48) })}
                      placeholder="Student loan"
                    />
                  </WizField>
                  <WizFieldRow>
                    <WizField label="Type">
                      <WizSelect value={debt.type || "other"} onChange={(value) => updateDebt(index, { type: value })} options={debtTypes} />
                    </WizField>
                    <WizField label="Balance">
                      <WizInput
                        type="number"
                        inputMode="decimal"
                        value={debt.balance || ""}
                        onChange={(value) => updateDebt(index, { balance: numericInput(value) })}
                        placeholder="4200"
                        prefix={currency}
                      />
                    </WizField>
                  </WizFieldRow>

                  {showEstimateDetails ? (
                    <WizFieldRow>
                      <WizField label="APR">
                        <WizInput
                          type="number"
                          inputMode="decimal"
                          value={debt.apr || ""}
                          onChange={(value) => updateDebt(index, { apr: numericInput(value) })}
                          placeholder="8.5"
                          suffix="%"
                        />
                      </WizField>
                      <WizField label="Minimum Payment">
                        <WizInput
                          type="number"
                          inputMode="decimal"
                          value={debt.minPayment || ""}
                          onChange={(value) =>
                            updateDebt(index, { minPayment: numericInput(value), minimum: numericInput(value) })
                          }
                          placeholder="125"
                          prefix={currency}
                        />
                      </WizField>
                    </WizFieldRow>
                  ) : (
                    <WizardChoiceTile variant="action" onClick={() => expandEstimate(debt, index)}>
                      <WizardActionContent
                        icon={<LineChart size={18} strokeWidth={2.2} />}
                        title="Improve Payoff Estimate"
                        description="Add APR and minimum payment."
                        endLabel="Optional"
                      />
                    </WizardChoiceTile>
                  )}

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap", paddingTop: 2 }}>
                    <WizBtn variant="ghost" onClick={() => removeDebt(index)} style={{ marginRight: "auto", color: T.status.red }}>
                      Remove
                    </WizBtn>
                    <WizBtn onClick={() => setEditingDebtId(null)} disabled={balance <= 0}>Save Debt</WizBtn>
                  </div>
                </WizFieldStack>
              </WizardSection>
            );
          })}
        </WizFieldStack>
      )}

      {recentlyRemoved ? (
        <div
          role="status"
          aria-live="polite"
          style={{
            display: "flex",
            minHeight: 44,
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginTop: 12,
            padding: "0 0 0 8px",
            borderTop: `1px solid ${T.border.subtle}`,
            borderBottom: `1px solid ${T.border.subtle}`,
            color: T.text.secondary,
            fontSize: 12,
          }}
        >
          <span><strong style={{ color: T.text.primary }}>{recentlyRemoved.debt.name || "Debt"}</strong> removed</span>
          <button
            type="button"
            className="wiz-tap"
            onClick={undoDebtRemoval}
            aria-label={`Undo Remove ${recentlyRemoved.debt.name || "Debt"}`}
            autoFocus
            style={{
              minHeight: 44,
              paddingInline: 10,
              border: "none",
              background: "transparent",
              color: T.text.secondary,
              font: "inherit",
              fontSize: 12,
              fontWeight: 850,
              cursor: "pointer",
            }}
          >
            Undo
          </button>
        </div>
      ) : null}

      {editingDebtId === null ? (
        <div
          className="setup-debt-actions"
          data-debt-action-group="true"
          style={{ marginTop: recentlyRemoved || rows.length > 0 ? 18 : 0 }}
        >
          <div data-debt-add-action="true">
            <WizardChoiceTile variant="action" onClick={addDebt} disabled={hasIncompleteDebt}>
              <WizardActionContent
                icon={<Plus size={18} strokeWidth={2.2} />}
                title={rows.length === 0 ? "Add Debt" : "Add Another Debt"}
                description={
                  rows.length === 0
                    ? "Add a loan or balance."
                    : "Add another loan or balance."
                }
              />
            </WizardChoiceTile>
          </div>
        </div>
      ) : null}

      <div
        style={{
          marginTop: 24,
          paddingTop: 20,
          borderTop: `1px solid ${T.border.subtle}`,
        }}
      >
        <WizField
          label="Credit Score (Optional)"
          hint={creditScoreInvalid
            ? <span role="alert" style={{ color: T.status.red }}>Enter a score from 300 to 850.</span>
            : "Use the latest score you know. Catalyst calculates utilization from card balances and limits."}
        >
          <WizInput
            type="number"
            inputMode="numeric"
            value={creditScore}
            onChange={(value) => onCreditScoreChange(value.replace(/[^0-9]/g, "").slice(0, 3))}
            placeholder="720"
            aria-invalid={creditScoreInvalid}
          />
        </WizField>
      </div>

      <NavRow onBack={onBack} onNext={onNext} onSkip={skipDebts} nextDisabled={hasIncompleteDebt || creditScoreInvalid} />
    </div>
  );
}
