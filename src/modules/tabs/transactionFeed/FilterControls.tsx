import type React from "react";

import { Calendar, ChevronDown, CreditCard, Filter, Search, X } from "../../icons";
import { T } from "../../constants.js";
import { haptic } from "../../haptics.js";
import { getCategoryLabel } from "./helpers";
import type { TransactionFeedFilterAction, TransactionFeedFilterState, TransactionFeedTimeframeKey } from "./model";

export type FilterPickerKind = "category" | "account";

type TimeframeOption = {
  key: TransactionFeedTimeframeKey;
  label: string;
  months: number | null;
};

interface FilterControlLabels {
  category: string;
  account: string;
  timeframe: string;
}

interface FilterControlCounts {
  categories: number;
  accounts: number;
  rules: number;
}

interface FilterControlsProps {
  filterState: TransactionFeedFilterState;
  dispatchFilterState: React.Dispatch<TransactionFeedFilterAction>;
  searchRef: React.RefObject<HTMLInputElement | null>;
  showFilters: boolean;
  hasFilters: boolean;
  hasDateFilter: boolean;
  labels: FilterControlLabels;
  counts: FilterControlCounts;
  availableHistoryLabel: string;
  availableTimeframeOptions: readonly TimeframeOption[];
  availableDateRange: { min: string; max: string };
  formatAccountLabel: (account: string) => string;
  clampCustomDate: (value: string) => string;
  onToggleFilters: () => void;
  onClearFilters: () => void;
  onOpenPicker: (kind: FilterPickerKind) => void;
  onOpenRules: () => void;
}

export function FilterControls({
  filterState,
  dispatchFilterState,
  searchRef,
  showFilters,
  hasFilters,
  hasDateFilter,
  labels,
  counts,
  availableHistoryLabel,
  availableTimeframeOptions,
  availableDateRange,
  formatAccountLabel,
  clampCustomDate,
  onToggleFilters,
  onClearFilters,
  onOpenPicker,
  onOpenRules,
}: FilterControlsProps) {
  const { searchQuery, activeCategory, activeAccount, timeframe, customDateFrom, customDateTo } = filterState;

  return (
    <>
      <div style={{ padding: "10px 16px", borderBottom: `1px solid ${T.border.subtle}`, background: T.bg.base }}>
        <div className="txn-filter-shell" style={{ display: "flex", flexDirection: "column", gap: 10, borderRadius: 0, border: "none", background: "transparent", boxShadow: "none", padding: 0 }}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 36px", gap: 6, alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, background: "transparent", borderRadius: 0, padding: "10px 0", border: "none", borderBottom: `1px solid ${showFilters || hasFilters || searchQuery ? T.accent.primary + "42" : T.border.subtle}`, minWidth: 0 }}>
              <Search size={16} color={T.text.dim} style={{ flexShrink: 0 }} />
              <input
                ref={searchRef}
                className="txn-search-input"
                type="text"
                placeholder="Search merchant, category, account"
                value={searchQuery}
                onChange={event => dispatchFilterState({ type: "setSearchQuery", value: event.target.value })}
                style={{ color: T.text.primary }}
              />
              {searchQuery && (
                <button type="button" onClick={() => dispatchFilterState({ type: "setSearchQuery", value: "" })} aria-label="Clear transaction search" style={{ background: "transparent", border: "none", borderRadius: 999, cursor: "pointer", padding: 4, display: "flex", color: T.accent.primary, flexShrink: 0 }}>
                  <X size={13} />
                </button>
              )}
            </div>
            <button type="button" onClick={onToggleFilters} aria-label={showFilters ? "Hide transaction filters" : "Show transaction filters"} style={{ width: 36, height: 36, minWidth: 36, minHeight: 36, borderRadius: 999, border: "none", background: "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: T.accent.primary, opacity: showFilters || hasFilters ? 1 : 0.72, boxShadow: "none", transition: "transform 0.2s, opacity 0.2s, color 0.2s" }}>
              <Filter size={18} strokeWidth={2.2} />
            </button>
          </div>
          {hasFilters && (
            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
              <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                Active Filters
              </span>
              {activeCategory && <span className="txn-active-chip">{getCategoryLabel(activeCategory)}</span>}
              {activeAccount && <span className="txn-active-chip">{formatAccountLabel(activeAccount)}</span>}
              {hasDateFilter && <span className="txn-active-chip">{timeframe === "custom" ? "Custom Range" : labels.timeframe}</span>}
              <button type="button" onClick={onClearFilters} className="txn-clear-filters">
                Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {showFilters && (
        <div style={{ padding: "0 16px 14px", borderTop: `1px solid ${T.accent.primary}24`, borderBottom: `1px solid ${T.accent.primary}26`, background: `linear-gradient(180deg, ${T.bg.surface}42, ${T.bg.base})`, boxShadow: `inset 0 1px 0 ${T.accent.primary}10, 0 18px 28px -30px rgba(0, 0, 0, 0.9)`, marginBottom: 10, animation: "txnSlideDown 0.2s ease-out" }}>
          <div className="txn-filter-panel">
            <div className="txn-filter-panel-heading">
              <div>
                <span className="txn-filter-kicker">Ledger Filters</span>
                <div className="txn-filter-title">Refine Transaction History</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <button type="button" onClick={onOpenRules} className="txn-clear-filters">Rules {counts.rules ? `(${counts.rules})` : ""}</button>
                {hasFilters && <button type="button" onClick={onClearFilters} className="txn-clear-filters">Clear All</button>}
              </div>
            </div>

            <div className="txn-filter-section">
              <div className="txn-filter-label-row"><Calendar size={13} /><span>Timeframe</span></div>
              <div className="txn-filter-history-note">{availableHistoryLabel}</div>
              <div className="txn-filter-chip-grid">
                {availableTimeframeOptions.map(option => {
                  const active = timeframe === option.key;
                  return (
                    <button type="button" key={option.key} onClick={() => { haptic.light(); dispatchFilterState({ type: "setTimeframe", value: option.key }); }} className="txn-filter-pill" data-active={String(active)}>
                      {option.label}
                    </button>
                  );
                })}
              </div>
              {timeframe === "custom" && (
                <div className="txn-date-range-grid">
                  <label className="txn-date-field">
                    <span>Start Date</span>
                    <input type="date" value={customDateFrom} min={availableDateRange.min || undefined} max={availableDateRange.max || undefined} onChange={event => dispatchFilterState({ type: "setCustomDateFrom", value: clampCustomDate(event.target.value) })} />
                  </label>
                  <label className="txn-date-field">
                    <span>End Date</span>
                    <input type="date" value={customDateTo} min={availableDateRange.min || undefined} max={availableDateRange.max || undefined} onChange={event => dispatchFilterState({ type: "setCustomDateTo", value: clampCustomDate(event.target.value) })} />
                  </label>
                </div>
              )}
            </div>

            <div className="txn-filter-section">
              <div className="txn-filter-label-row">
                <Filter size={13} />
                <span>Categories</span>
                {activeCategory && <button type="button" className="txn-filter-inline-clear" onClick={() => dispatchFilterState({ type: "setActiveCategory", value: null })}>Clear</button>}
              </div>
              <button type="button" className="txn-filter-select-button" data-active={String(Boolean(activeCategory))} onClick={() => onOpenPicker("category")}>
                <span><strong>{labels.category}</strong><small>{counts.categories} categor{counts.categories === 1 ? "y" : "ies"} available</small></span>
                <ChevronDown size={16} />
              </button>
            </div>

            <div className="txn-filter-section">
              <div className="txn-filter-label-row">
                <CreditCard size={13} />
                <span>Accounts</span>
                {activeAccount && <button type="button" className="txn-filter-inline-clear" onClick={() => dispatchFilterState({ type: "setActiveAccount", value: null })}>Clear</button>}
              </div>
              <button type="button" className="txn-filter-select-button" data-active={String(Boolean(activeAccount))} onClick={() => onOpenPicker("account")}>
                <span><strong>{labels.account}</strong><small>{counts.accounts} account{counts.accounts === 1 ? "" : "s"} available</small></span>
                <ChevronDown size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
