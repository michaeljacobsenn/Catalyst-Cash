import type React from "react";

import BrandMark from "../../components/BrandMark.js";
import { Check, CreditCard, Filter, Search, X } from "../../icons";
import { getCategoryLabel, getCategoryMeta } from "./helpers";
import type { TransactionFeedFilterAction } from "./model";
import type { FilterPickerKind } from "./FilterControls";
import type { IconComponent } from "./types";

export interface AccountPickerGroup {
  label: string;
  items: Array<{ raw: string; label: string; name: string }>;
}

export interface DrawerGestureHandlers {
  stopTouchPropagation: (event: React.TouchEvent) => void;
  onTouchStart: (event: React.TouchEvent) => void;
  onTouchMove: (event: React.TouchEvent) => void;
  onDragEnd: (event: React.TouchEvent, close: () => void) => void;
}

interface FilterPickerDrawerProps {
  drawerRef: React.RefObject<HTMLElement | null>;
  picker: FilterPickerKind;
  search: string;
  activeCategory: string | null;
  activeAccount: string | null;
  categoryPickerOptions: string[];
  accountPickerGroups: AccountPickerGroup[];
  categoryIconMap: Record<string, IconComponent>;
  dispatchFilterState: React.Dispatch<TransactionFeedFilterAction>;
  setSearch: (value: string) => void;
  onClose: () => void;
  gestureHandlers: DrawerGestureHandlers;
}

export function FilterPickerDrawer({
  drawerRef,
  picker,
  search,
  activeCategory,
  activeAccount,
  categoryPickerOptions,
  accountPickerGroups,
  categoryIconMap,
  dispatchFilterState,
  setSearch,
  onClose,
  gestureHandlers,
}: FilterPickerDrawerProps) {
  return (
    <div className="txn-payment-drawer-backdrop" onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()} onTouchMove={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}>
      <section
        ref={drawerRef}
        className="txn-payment-drawer txn-filter-picker-drawer"
        aria-label={picker === "category" ? "Select transaction category" : "Select transaction account"}
        onMouseDown={event => event.stopPropagation()}
        onTouchStart={gestureHandlers.stopTouchPropagation}
        onTouchMove={gestureHandlers.stopTouchPropagation}
        onTouchEnd={gestureHandlers.stopTouchPropagation}
      >
        <div className="txn-payment-drawer-swipe-surface" aria-label="Swipe down from the drawer header to close" onTouchStart={gestureHandlers.onTouchStart} onTouchMove={gestureHandlers.onTouchMove} onTouchEnd={event => gestureHandlers.onDragEnd(event, onClose)}>
          <div className="txn-payment-drawer-drag-zone"><div className="txn-payment-drawer-grabber" /></div>
          <div className="txn-payment-drawer-header">
            <div>
              <span className="txn-filter-kicker">{picker === "category" ? "Transaction Category" : "Transaction Account"}</span>
              <h3>{picker === "category" ? "Choose Category" : "Choose Account"}</h3>
              <p>{picker === "category" ? "Filter ledger activity by a clean transaction category." : "Filter ledger activity by the exact linked or manual account label."}</p>
            </div>
            <button type="button" className="txn-payment-drawer-close" aria-label="Close filter selector" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="txn-payment-search">
          <Search size={17} />
          <input type="text" value={search} onChange={event => setSearch(event.target.value)} placeholder={picker === "category" ? "Search categories" : "Search accounts"} autoComplete="off" />
          {search && <button type="button" aria-label="Clear filter search" onClick={() => setSearch("")}><X size={14} /></button>}
        </div>

        <div className="txn-filter-picker-list">
          <button
            type="button"
            className="txn-filter-picker-choice"
            data-active={String(picker === "category" ? !activeCategory : !activeAccount)}
            onClick={() => {
              if (picker === "category") dispatchFilterState({ type: "setActiveCategory", value: null });
              else dispatchFilterState({ type: "setActiveAccount", value: null });
              onClose();
            }}
          >
            {picker === "category" ? <Filter size={18} /> : <CreditCard size={18} />}
            <span><strong>{picker === "category" ? "All Categories" : "All Accounts"}</strong><small>Show every retained transaction</small></span>
            {(picker === "category" ? !activeCategory : !activeAccount) && <Check size={17} />}
          </button>

          {picker === "category" ? (
            categoryPickerOptions.length ? (
              categoryPickerOptions.map(category => {
                const active = activeCategory === category;
                const meta = getCategoryMeta(category, categoryIconMap);
                return (
                  <button type="button" key={category} className="txn-filter-picker-choice" data-active={String(active)} onClick={() => { dispatchFilterState({ type: "setActiveCategory", value: category }); onClose(); }}>
                    {meta.icon ? <meta.icon size={18} color={meta.color} /> : <Filter size={18} />}
                    <span><strong>{getCategoryLabel(category)}</strong><small>Category filter</small></span>
                    {active && <Check size={17} />}
                  </button>
                );
              })
            ) : (
              <div className="txn-payment-empty">No categories match that search.</div>
            )
          ) : accountPickerGroups.length ? (
            accountPickerGroups.map(group => (
              <div className="txn-filter-picker-group" key={group.label}>
                <div className="txn-filter-picker-group-label">{group.label}</div>
                {group.items.map(account => {
                  const active = activeAccount === account.raw;
                  return (
                    <button type="button" key={account.raw} className="txn-filter-picker-choice" data-active={String(active)} onClick={() => { dispatchFilterState({ type: "setActiveAccount", value: account.raw }); onClose(); }}>
                      <BrandMark identifier={group.label || account.raw} kind="institution" size="sm" fallback={account.name} />
                      <span><strong>{account.name}</strong><small>Account filter</small></span>
                      {active && <Check size={17} />}
                    </button>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="txn-payment-empty">No accounts match that search.</div>
          )}
        </div>
      </section>
    </div>
  );
}
