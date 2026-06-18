import { createPortal } from "react-dom";

import { Button } from "../../components/Button.js";
import SearchableSelect from "../../SearchableSelect.js";
import { T } from "../../constants.js";
import { X } from "../../icons";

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

interface StackOption {
  value: string;
  label: string;
  group?: string;
}

interface StackOverlaysProps {
  stackAssignment: StackAssignmentState | null;
  newStack: NewStackState | null;
  stackCardEdit: StackCardEditState | null;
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
}

export default function StackOverlays({
  stackAssignment,
  newStack,
  stackCardEdit,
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
                  Stack assignment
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
              <Button variant="primary" onClick={onSaveStackAssignment}>Save stack</Button>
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
                  Custom stack
                </div>
                <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900, marginTop: T.spacing.xs }}>
                  Create new stack
                </div>
              </div>
              <Button variant="icon" aria-label="Close create stack" icon={<X size={16} />} onClick={onCloseNewStack} />
            </div>
            <label style={{ display: "grid", gap: T.spacing.xs, color: T.text.secondary, fontSize: T.type.sm.fontSize, fontWeight: 800 }}>
              Stack name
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
              <Button variant="primary" disabled={!newStack.name.trim()} onClick={onCreateCustomStack}>Create stack</Button>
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
                  Payment method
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
              <Button variant="primary" disabled={!stackCardEdit.stagedValue} onClick={onSaveStackCardEdit}>Apply to all</Button>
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
    </>
  );
}
