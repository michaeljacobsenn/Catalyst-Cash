import { createPortal } from "react-dom";

import { Button } from "../../components/Button.js";
import SearchableSelect from "../../SearchableSelect.js";
import { T } from "../../constants.js";
import { Check, X } from "../../icons";

export interface StackAssignmentState {
  renewalIndex: number;
  itemName: string;
  currentValue: string;
  stagedValue: string;
}

export interface NewStackState {
  renewalIndex: number;
  name: string;
  color: string;
}

export interface StackCardEditState {
  stackId: string;
  stackName: string;
  affectedCount: number;
  currentValue: string;
  stagedValue: string;
}

export interface BulkCardEditBill {
  index: number;
  name: string;
  currentValue: string;
  currentLabel: string;
}

export interface BulkCardEditState {
  mode: "all" | "select";
  bills: BulkCardEditBill[];
  selected: Record<number, boolean>;
  stagedValue: string;
}

interface StackOption {
  value: string;
  label: string;
  group?: string;
}

interface StackOverlaysProps {
  stackAssignment: StackAssignmentState | null;
  newStack: NewStackState | null;
  stackCardEdit: StackCardEditState | null;
  bulkCardEdit: BulkCardEditState | null;
  stackOptions: StackOption[];
  paymentOptions: StackOption[];
  onCloseStackAssignment: () => void;
  onStageStackAssignment: (value: string) => void;
  onCreateStackFromAssignment: () => void;
  onSaveStackAssignment: () => void;
  onCloseNewStack: () => void;
  onRenameNewStack: (name: string) => void;
  onCreateCustomStack: () => void;
  onCloseStackCardEdit: () => void;
  onStageStackCardEdit: (value: string) => void;
  onSaveStackCardEdit: () => void;
  onCloseBulkCardEdit: () => void;
  onStageBulkCardEdit: (value: string) => void;
  onToggleBulkCardBill: (index: number) => void;
  onSaveBulkCardEdit: () => void;
}

export default function StackOverlays({
  stackAssignment,
  newStack,
  stackCardEdit,
  bulkCardEdit,
  stackOptions,
  paymentOptions,
  onCloseStackAssignment,
  onStageStackAssignment,
  onCreateStackFromAssignment,
  onSaveStackAssignment,
  onCloseNewStack,
  onRenameNewStack,
  onCreateCustomStack,
  onCloseStackCardEdit,
  onStageStackCardEdit,
  onSaveStackCardEdit,
  onCloseBulkCardEdit,
  onStageBulkCardEdit,
  onToggleBulkCardBill,
  onSaveBulkCardEdit,
}: StackOverlaysProps) {
  if (typeof document === "undefined") return null;

  const stackAssignmentOverlay = stackAssignment
    ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Change stack for ${stackAssignment.itemName}`}
          data-stack-assignment-sheet="true"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onCloseStackAssignment();
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 99998,
            background: "rgba(0,0,0,0.46)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            padding: T.spacing.md,
          }}
        >
          <div
            style={{
              width: "min(100%, 520px)",
              borderRadius: T.radius.xl,
              border: `1px solid ${T.border.default}`,
              background: T.bg.card,
              boxShadow: T.shadow.elevated,
              padding: T.spacing.lg,
              display: "grid",
              gap: T.spacing.md,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.md }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize, fontFamily: T.font.sans, fontWeight: 800, letterSpacing: 0, textTransform: "none" }}>
                  Stack Assignment
                </div>
                <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900, marginTop: T.spacing.xs }}>
                  {stackAssignment.itemName}
                </div>
                {stackAssignment.currentValue ? (
                  <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, marginTop: T.spacing.xs }}>
                    Current: {stackOptions.find((option) => option.value === stackAssignment.currentValue)?.label || stackAssignment.currentValue}
                  </div>
                ) : null}
              </div>
              <Button variant="icon" aria-label="Close stack assignment" icon={<X size={16} />} onClick={onCloseStackAssignment} />
            </div>
            <SearchableSelect
              value={stackAssignment.stagedValue}
              displayValue={stackOptions.find((option) => option.value === stackAssignment.stagedValue)?.label || "No stack (standalone)"}
              options={stackOptions}
              placeholder="Choose stack"
              searchPlaceholder="Search stacks"
              onChange={(value) => {
                if (value === "__create_stack__") {
                  onCreateStackFromAssignment();
                  return;
                }
                onStageStackAssignment(value);
              }}
            />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: T.spacing.sm }}>
              <Button variant="secondary" onClick={onCloseStackAssignment}>Cancel</Button>
              <Button variant="primary" onClick={onSaveStackAssignment}>Save Stack</Button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  const newStackOverlay = newStack
    ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create new stack"
          data-create-stack-modal="true"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onCloseNewStack();
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 99999,
            background: "rgba(0,0,0,0.52)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: T.spacing.lg,
          }}
        >
          <div style={{ width: "min(100%, 440px)", borderRadius: T.radius.xl, border: `1px solid ${T.border.default}`, background: T.bg.card, boxShadow: T.shadow.card, padding: T.spacing.lg, display: "grid", gap: T.spacing.md }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: T.spacing.md, alignItems: "center" }}>
              <div>
                <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize, fontFamily: T.font.sans, fontWeight: 800, letterSpacing: 0, textTransform: "none" }}>
                  Custom Stack
                </div>
                <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900, marginTop: T.spacing.xs }}>
                  Create New Stack
                </div>
              </div>
              <Button variant="icon" aria-label="Close create stack" icon={<X size={16} />} onClick={onCloseNewStack} />
            </div>
            <label style={{ display: "grid", gap: T.spacing.xs, color: T.text.secondary, fontSize: T.type.sm.fontSize, fontWeight: 800 }}>
              Stack Name
              <input
                value={newStack.name}
                onChange={(event) => onRenameNewStack(event.target.value)}
                placeholder="Household streaming"
                autoFocus
                style={{
                  minHeight: T.buttonHeight.md,
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.border.default}`,
                  background: T.bg.surface,
                  color: T.text.primary,
                  padding: `0 ${T.spacing.md}px`,
                  fontSize: T.type.base.fontSize,
                }}
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: T.spacing.sm }}>
              <Button variant="secondary" onClick={onCloseNewStack}>Cancel</Button>
              <Button variant="primary" disabled={!newStack.name.trim()} onClick={onCreateCustomStack}>Create Stack</Button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  const stackCardEditOverlay = stackCardEdit
    ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit payment method for ${stackCardEdit.stackName}`}
          data-stack-card-edit-sheet="true"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onCloseStackCardEdit();
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 99998,
            background: "rgba(0,0,0,0.46)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            padding: T.spacing.md,
          }}
        >
          <div
            style={{
              width: "min(100%, 520px)",
              borderRadius: T.radius.xl,
              border: `1px solid ${T.border.default}`,
              background: T.bg.card,
              boxShadow: T.shadow.elevated,
              padding: T.spacing.lg,
              display: "grid",
              gap: T.spacing.md,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.md }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize, fontFamily: T.font.sans, fontWeight: 800, letterSpacing: 0, textTransform: "none" }}>
                  Payment Method
                </div>
                <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900, marginTop: T.spacing.xs }}>
                  {stackCardEdit.stackName}
                </div>
                <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, marginTop: T.spacing.xs }}>
                  Updates {stackCardEdit.affectedCount} {stackCardEdit.affectedCount === 1 ? "subscription" : "subscriptions"} in this stack
                </div>
                {stackCardEdit.currentValue ? (
                  <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, marginTop: T.spacing.xs }}>
                    Current: {paymentOptions.find((option) => option.value === stackCardEdit.currentValue)?.label || stackCardEdit.currentValue}
                  </div>
                ) : (
                  <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize, marginTop: T.spacing.xs }}>
                    Mixed payment methods
                  </div>
                )}
              </div>
              <Button variant="icon" aria-label="Close payment method editor" icon={<X size={16} />} onClick={onCloseStackCardEdit} />
            </div>
            <SearchableSelect
              value={stackCardEdit.stagedValue}
              displayValue={paymentOptions.find((option) => option.value === stackCardEdit.stagedValue)?.label || "Choose payment method"}
              options={paymentOptions}
              placeholder="Choose payment method"
              searchPlaceholder="Search cards & accounts"
              onChange={onStageStackCardEdit}
            />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: T.spacing.sm }}>
              <Button variant="secondary" onClick={onCloseStackCardEdit}>Cancel</Button>
              <Button variant="primary" disabled={!stackCardEdit.stagedValue} onClick={onSaveStackCardEdit}>Apply To All</Button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  const bulkSelectedCount = bulkCardEdit
    ? bulkCardEdit.mode === "all"
      ? bulkCardEdit.bills.length
      : bulkCardEdit.bills.filter((bill) => bulkCardEdit.selected[bill.index]).length
    : 0;
  const bulkCanApply = Boolean(bulkCardEdit?.stagedValue) && bulkSelectedCount > 0;

  const bulkCardEditOverlay = bulkCardEdit
    ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={bulkCardEdit.mode === "all" ? "Edit payment method for all bills" : "Edit payment method for selected bills"}
          data-bulk-card-edit-sheet="true"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onCloseBulkCardEdit();
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 99998,
            background: "rgba(0,0,0,0.46)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            padding: T.spacing.md,
          }}
        >
          <div
            style={{
              width: "min(100%, 520px)",
              maxHeight: "calc(100vh - 32px)",
              borderRadius: T.radius.xl,
              border: `1px solid ${T.border.default}`,
              background: T.bg.card,
              boxShadow: T.shadow.elevated,
              padding: T.spacing.lg,
              display: "grid",
              gap: T.spacing.md,
              gridTemplateRows: bulkCardEdit.mode === "select" ? "auto auto minmax(0, 1fr) auto" : "auto auto auto",
              minHeight: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.md }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize, fontFamily: T.font.sans, fontWeight: 800 }}>
                  Payment Method
                </div>
                <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900, marginTop: T.spacing.xs }}>
                  {bulkCardEdit.mode === "all" ? "All Bills" : "Selected Bills"}
                </div>
                <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, marginTop: T.spacing.xs }}>
                  {bulkCardEdit.mode === "all"
                    ? `Updates ${bulkSelectedCount} ${bulkSelectedCount === 1 ? "bill" : "bills"}`
                    : `${bulkSelectedCount} of ${bulkCardEdit.bills.length} selected`}
                </div>
              </div>
              <Button variant="icon" aria-label="Close payment method editor" icon={<X size={16} />} onClick={onCloseBulkCardEdit} />
            </div>
            <SearchableSelect
              value={bulkCardEdit.stagedValue}
              displayValue={paymentOptions.find((option) => option.value === bulkCardEdit.stagedValue)?.label || "Choose payment method"}
              options={paymentOptions}
              placeholder="Choose payment method"
              searchPlaceholder="Search cards & accounts"
              onChange={onStageBulkCardEdit}
            />
            {bulkCardEdit.mode === "select" ? (
              <div
                style={{
                  overflowY: "auto",
                  minHeight: 0,
                  display: "grid",
                  gap: T.spacing.xs,
                  border: `1px solid ${T.border.subtle}`,
                  borderRadius: T.radius.md,
                  padding: T.spacing.xs,
                }}
              >
                {bulkCardEdit.bills.map((bill) => {
                  const checked = Boolean(bulkCardEdit.selected[bill.index]);
                  return (
                    <button
                      key={bill.index}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => onToggleBulkCardBill(bill.index)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: T.spacing.sm,
                        textAlign: "left",
                        width: "100%",
                        border: "none",
                        borderRadius: T.radius.sm,
                        background: checked ? T.accent.primaryDim : "transparent",
                        color: T.text.primary,
                        cursor: "pointer",
                        padding: `${T.spacing.sm}px ${T.spacing.sm}px`,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          flex: "0 0 auto",
                          width: 18,
                          height: 18,
                          borderRadius: 6,
                          border: `1.5px solid ${checked ? T.accent.primary : T.border.default}`,
                          background: checked ? T.accent.primary : "transparent",
                          color: T.bg.base,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          lineHeight: 1,
                        }}
                      >
                        {checked ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : null}
                      </span>
                      <span style={{ minWidth: 0, display: "grid", gap: 1 }}>
                        <span style={{ fontSize: T.type.sm.fontSize, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {bill.name}
                        </span>
                        <span style={{ fontSize: T.type.xs.fontSize, color: T.text.dim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {bill.currentLabel || "No payment method"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: T.spacing.sm }}>
              <Button variant="secondary" onClick={onCloseBulkCardEdit}>Cancel</Button>
              <Button variant="primary" disabled={!bulkCanApply} onClick={onSaveBulkCardEdit}>
                {bulkCardEdit.mode === "all" ? "Apply To All" : `Apply To ${bulkSelectedCount}`}
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      {stackAssignmentOverlay}
      {newStackOverlay}
      {stackCardEditOverlay}
      {bulkCardEditOverlay}
    </>
  );
}
