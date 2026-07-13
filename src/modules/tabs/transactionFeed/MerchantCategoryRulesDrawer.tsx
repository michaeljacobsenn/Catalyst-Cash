import type React from "react";

import { ListOrdered, Trash2, X } from "../../icons";
import { getCategoryLabel } from "./helpers";
import type { DrawerGestureHandlers } from "./FilterPickerDrawer";
import { isPotentialExclusionRule, type MerchantCategoryRule } from "./merchantCategoryRules";

interface MerchantCategoryRulesDrawerProps {
  drawerRef: React.RefObject<HTMLElement | null>;
  rules: MerchantCategoryRule[];
  onDeleteRule: (ruleId: string) => void | Promise<void>;
  onClose: () => void;
  gestureHandlers: DrawerGestureHandlers;
}

function formatRuleName(value: string) {
  return String(value || "")
    .trim()
    .split(/([\s_-]+)/)
    .map((part) => /^[a-z0-9]/i.test(part) ? `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}` : part)
    .join("");
}

export function MerchantCategoryRulesDrawer({
  drawerRef,
  rules,
  onDeleteRule,
  onClose,
  gestureHandlers,
}: MerchantCategoryRulesDrawerProps) {
  return (
    <div className="txn-payment-drawer-backdrop" onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()} onTouchMove={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}>
      <section
        ref={drawerRef}
        className="txn-payment-drawer txn-filter-picker-drawer"
        aria-label="Manage merchant category rules"
        onMouseDown={event => event.stopPropagation()}
        onTouchStart={gestureHandlers.stopTouchPropagation}
        onTouchMove={gestureHandlers.stopTouchPropagation}
        onTouchEnd={gestureHandlers.stopTouchPropagation}
      >
        <div className="txn-payment-drawer-swipe-surface" aria-label="Swipe down from the drawer header to close" onTouchStart={gestureHandlers.onTouchStart} onTouchMove={gestureHandlers.onTouchMove} onTouchEnd={event => gestureHandlers.onDragEnd(event, onClose)}>
          <div className="txn-payment-drawer-drag-zone"><div className="txn-payment-drawer-grabber" /></div>
          <div className="txn-payment-drawer-header">
            <div>
              <span className="txn-filter-kicker">Category Rules</span>
              <h3>Merchant Rules</h3>
              <p>Saved rules automatically categorize matching Ledger transactions. Delete one to stop applying it to current and future matches.</p>
            </div>
            <button type="button" className="txn-payment-drawer-close" aria-label="Close category rules" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="txn-filter-picker-list">
          {rules.length ? (
            rules.map(rule => {
              const isExclusion = isPotentialExclusionRule(rule);
              return (
                <div className="txn-filter-picker-choice txn-merchant-rule-choice" key={rule.id} data-active="false" style={{ cursor: "default" }}>
                  <ListOrdered size={18} />
                  <span>
                    <strong>{formatRuleName(rule.pattern)}</strong>
                    <small>
                      {isExclusion
                        ? `${rule.matchMode === "exact" ? "Exact match" : "Contains"} excluded from reward potential`
                        : `${rule.matchMode === "exact" ? "Exact match" : "Contains"} to ${getCategoryLabel(rule.category)}`}
                    </small>
                  </span>
                  <button type="button" aria-label={isExclusion ? `Restore ${rule.pattern} merchant rule` : `Delete ${rule.pattern} category rule`} className="txn-filter-inline-clear" onClick={() => void onDeleteRule(rule.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })
          ) : (
            <div className="txn-payment-empty">No merchant rules yet.</div>
          )}
        </div>
      </section>
    </div>
  );
}
