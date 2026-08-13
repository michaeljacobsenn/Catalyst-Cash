import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

import type { Renewal } from "../../../types/index.js";
import { Button } from "../../components/Button.js";
import { T } from "../../constants.js";
import { AlertCircle, CheckCircle2, Link2, Search } from "../../icons.js";
import { removeRenewalLedgerRelationship } from "../../renewalLedgerLinks/actions.js";
import {
  futureMatchingRuleNeedsReview,
} from "../../renewalLedgerLinks/futureMatching.js";
import {
  isConfirmedSpendEligible,
  transactionDate,
  transactionId,
} from "../../renewalLedgerLinks/normalize.js";
import { applyRenewalLedgerSelection } from "../../renewalLedgerLinks/selectionActions.js";
import { selectRenewalLedgerMatches } from "../../renewalLedgerLinks/selectors.js";
import type { RenewalLedgerLinkLoadState } from "../../renewalLedgerLinks/storage.js";
import type {
  RenewalLedgerMatchResult,
  RenewalLedgerTransaction,
} from "../../renewalLedgerLinks/types.js";
import ManualEntryDialog from "../../portfolio/ManualEntryDialog.js";

import RenewalLedgerActivityList, {
  type RenewalLedgerActivityState,
  type RenewalLedgerTransactionRow,
} from "./RenewalLedgerActivityList.js";
import RenewalLedgerDecisionDialog from "./RenewalLedgerDecisionDialog.js";
import RenewalLedgerFutureControl from "./RenewalLedgerFutureControl.js";
import RenewalLedgerUnavailableState from "./RenewalLedgerUnavailableState.js";
import RenewalLedgerViewAction from "./RenewalLedgerViewAction.js";
import {
  drawerChangeParts,
  drawerFutureApprovalState,
  drawerFutureMatchingStatus,
  drawerIdSetsMatch,
  drawerRowsFor,
  drawerSaveLabel,
  drawerToggleDirty,
  drawerTrackingIntent,
  initialFutureMatchingChecked,
} from "./renewalLedgerDrawerModel.js";
import "./RenewalLedgerLinkDrawer.css";

interface Props {
  renewal: Renewal;
  result: RenewalLedgerMatchResult;
  links: RenewalLedgerLinkLoadState;
  storeHealthy: boolean;
  privacyMode: boolean;
  onClose: () => void;
  onViewLedger: () => void;
}

type LedgerPageKey = "linked" | "suggested" | "excluded" | "search";

function transactionLabel(transaction: RenewalLedgerTransaction) {
  return String(transaction.merchantName || transaction.description || transaction.name || "Ledger entry");
}

function plural(count: number, noun: string) {
  const label = count === 1 ? noun : noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`;
  return `${count} ${label}`;
}

export default function RenewalLedgerLinkDrawer({ renewal, result, links, storeHealthy, privacyMode, onClose, onViewLedger }: Props) {
  const renewalId = String(renewal.id || "");
  const linkRecord = links.store.byRenewalId[renewalId];
  const groups = useMemo(() => selectRenewalLedgerMatches(result, renewalId), [renewalId, result]);
  const linkedRows: RenewalLedgerTransactionRow[] = useMemo(() => drawerRowsFor(groups.linked, result), [groups.linked, result]);
  const suggestedRows: RenewalLedgerTransactionRow[] = useMemo(() => drawerRowsFor(groups.suggested, result), [groups.suggested, result]);
  const excludedRows: RenewalLedgerTransactionRow[] = useMemo(() => drawerRowsFor(groups.excluded, result), [groups.excluded, result]);
  const currentLinkedIds = useMemo(() => new Set(groups.linked.map((match) => match.transactionId)), [groups.linked]);
  const [originalLinkedIds] = useState(() => new Set(currentLinkedIds));
  const linkBaselineChanged = !drawerIdSetsMatch(currentLinkedIds, originalLinkedIds);
  const displayedIds = useMemo(() => new Set([
    ...linkedRows.map((row) => transactionId(row.transaction)),
    ...suggestedRows.map((row) => transactionId(row.transaction)),
    ...excludedRows.map((row) => transactionId(row.transaction)),
  ]), [excludedRows, linkedRows, suggestedRows]);
  const [selectedIds, setSelectedIds] = useState(() => new Set(originalLinkedIds));
  const [futureMatchingChecked, setFutureMatchingChecked] = useState(() => initialFutureMatchingChecked(linkRecord));
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false);
  const [confirmReassignment, setConfirmReassignment] = useState(false);
  const [pageByGroup, setPageByGroup] = useState<Record<LedgerPageKey, number>>({
    linked: 0,
    suggested: 0,
    excluded: 0,
    search: 0,
  });
  const query = search.trim().toLowerCase();
  const matchingSearchRows = useMemo(() => [...result.transactionsById.values()]
    .filter(isConfirmedSpendEligible)
    .filter((transaction) => {
      const id = transactionId(transaction);
      if (!id || displayedIds.has(id)) return false;
      if (!query) return false;
      return `${transactionLabel(transaction)} ${transactionDate(transaction)}`.toLowerCase().includes(query);
    })
    .map((transaction) => ({
      transaction,
      match: result.byTransactionId.get(transactionId(transaction)) || {
        transactionId: transactionId(transaction),
        renewalId: null,
        competingRenewalIds: [],
        state: "unlinked" as const,
        reasons: [],
        priceReview: false,
      },
    })), [displayedIds, query, result]);
  const alreadyShownMatchesQuery = query && [...displayedIds].some((id) => {
    const transaction = result.transactionsById.get(id);
    return transaction && `${transactionLabel(transaction)} ${transactionDate(transaction)}`.toLowerCase().includes(query);
  });
  const removedIds = [...originalLinkedIds].filter((id) => !selectedIds.has(id));
  const addedIds = [...selectedIds].filter((id) => !originalLinkedIds.has(id));
  const reassignedIds = addedIds.filter((id) => {
    const match = result.byTransactionId.get(id);
    return match?.state === "linked" && Boolean(match.renewalId) && match.renewalId !== renewalId;
  });
  const reviewedOwnerRenewalIds = Object.fromEntries(addedIds.map((id) => {
    const match = result.byTransactionId.get(id);
    const owner = match?.state === "linked" && match.renewalId ? String(match.renewalId) : null;
    return [id, owner];
  }));
  const newLinkCount = addedIds.length - reassignedIds.length;
  const ruleNeedsReview = Boolean(
    linkRecord && futureMatchingRuleNeedsReview(linkRecord, renewal)
  );
  const requestedTrackingChange = drawerTrackingIntent(linkRecord, futureMatchingChecked) ||
    (futureMatchingChecked && ruleNeedsReview ? "enable" : null);
  const selectionChanged = removedIds.length > 0 || addedIds.length > 0;
  const changed = selectionChanged ||
    drawerToggleDirty(linkRecord, futureMatchingChecked) ||
    (futureMatchingChecked && ruleNeedsReview);
  const selectedTransactions = [...selectedIds]
    .map((id) => result.transactionsById.get(id))
    .filter((transaction): transaction is RenewalLedgerTransaction => Boolean(transaction))
    .sort((left, right) => transactionDate(right).localeCompare(transactionDate(left)));
  const { warning: futureApprovalWarning, approveFutureMatching } = drawerFutureApprovalState({
    checked: futureMatchingChecked,
    record: linkRecord,
    renewal,
    ruleNeedsReview,
    selectedTransactions,
    selectedTransactionCount: selectedIds.size,
  });
  const trackingChange = futureApprovalWarning
    ? drawerTrackingIntent(linkRecord, false)
    : requestedTrackingChange;
  const canSave = !linkBaselineChanged && changed && (Boolean(linkRecord) || selectedIds.size > 0);
  const futureStatus = drawerFutureMatchingStatus({ record: linkRecord, renewal, storeHealthy });
  const unavailableLinkedCount = Math.max(0, groups.linked.length - linkedRows.length);

  const style = {
    "--renewal-ledger-bg": T.bg.base,
    "--renewal-ledger-card": T.bg.card,
    "--renewal-ledger-elevated": T.bg.elevated,
    "--renewal-ledger-surface": T.bg.surface,
    "--renewal-ledger-border": T.border.default,
    "--renewal-ledger-border-subtle": T.border.subtle,
    "--renewal-ledger-text": T.text.primary,
    "--renewal-ledger-text-secondary": T.text.secondary,
    "--renewal-ledger-text-dim": T.text.dim,
    "--renewal-ledger-accent": T.accent.primary,
    "--renewal-ledger-accent-dim": T.accent.primaryDim,
    "--renewal-ledger-success": T.status.green,
    "--renewal-ledger-success-dim": T.status.greenDim,
    "--renewal-ledger-warning": T.status.amber,
    "--renewal-ledger-warning-dim": T.status.amberDim,
    "--renewal-ledger-danger": T.status.red,
    "--renewal-ledger-danger-dim": T.status.redDim,
  } as CSSProperties;

  const toggle = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else {
      const transaction = result.transactionsById.get(id);
      if (!transaction || !isConfirmedSpendEligible(transaction)) return current;
      next.add(id);
    }
    return next;
  });

  const apply = async ({ removeAll = false }: { removeAll?: boolean } = {}) => {
    if (linkBaselineChanged) {
      setError("Ledger links changed while this drawer was open. Close and reopen it before saving.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (removeAll) {
        await removeRenewalLedgerRelationship(renewalId);
      } else {
        await applyRenewalLedgerSelection({
          renewal,
          transactions: [...result.transactionsById.values()],
          selectedIds,
          reviewedLinkedIds: originalLinkedIds,
          reviewedOwnerRenewalIds,
          approveFutureMatching,
        });
      }
      onClose();
    } catch {
      setError("Catalyst could not save these Ledger links. Your selections are preserved; try again.");
      setSaving(false);
    }
  };

  const save = () => {
    if (reassignedIds.length > 0) {
      setConfirmReassignment(true);
      return;
    }
    void apply();
  };

  const renderPagedRows = (
    rows: RenewalLedgerTransactionRow[],
    state: RenewalLedgerActivityState,
    pageKey: LedgerPageKey,
    label: string
  ) => (
    <RenewalLedgerActivityList
      rows={rows}
      state={state}
      page={pageByGroup[pageKey]}
      label={label}
      privacyMode={privacyMode}
      renewalId={renewalId}
      selectedIds={selectedIds}
      originalLinkedIds={originalLinkedIds}
      onToggle={toggle}
      onPageChange={(page) => setPageByGroup((current) => ({ ...current, [pageKey]: page }))}
    />
  );

  const renderGroup = ({
    id,
    title,
    description,
    rows,
    state,
    pageKey,
    action,
    count = rows.length,
  }: {
    id: string;
    title: string;
    description: string;
    rows: RenewalLedgerTransactionRow[];
    state: "linked" | "suggested" | "excluded";
    pageKey: LedgerPageKey;
    action?: ReactNode;
    count?: number;
  }) => count > 0 ? (
    <section className="renewal-ledger-group" aria-labelledby={`${id}-title`}>
      <div className="renewal-ledger-group__heading">
        <div>
          <h3 id={`${id}-title`}>{title} <span>{count}</span></h3>
          <p>{description}</p>
        </div>
        {action}
      </div>
      {rows.length > 0 ? renderPagedRows(rows, state, pageKey, title.toLowerCase()) : null}
    </section>
  ) : null;

  const changeParts = drawerChangeParts({
    newLinkCount,
    reassignedCount: reassignedIds.length,
    removedCount: removedIds.length,
    trackingChange,
  });
  const saveLabel = drawerSaveLabel({
    newLinkCount,
    reassignedCount: reassignedIds.length,
    removedCount: removedIds.length,
    trackingChange,
    hadError: Boolean(error),
    automaticMatchingBlocked: Boolean(futureApprovalWarning),
  });

  if (!storeHealthy) {
    return (
      <ManualEntryDialog
        open
        onClose={onClose}
        eyebrow="Ledger Tracking"
        title={`Review Matches for ${renewal.name}`}
        description="Select the posted charges or outgoing transfers that pay this expense. Nothing changes until you save."
        accent={T.accent.primary}
        contentStyle={{ padding: 0, overflow: "hidden", alignContent: "stretch" }}
      >
        <div className="renewal-ledger-drawer" style={style}>
          <div className="renewal-ledger-drawer__scroll">
            <RenewalLedgerUnavailableState />
          </div>
          <div className="renewal-ledger-drawer__footer">
            <Button variant="secondary" size="medium" onClick={onClose}>Close</Button>
          </div>
        </div>
      </ManualEntryDialog>
    );
  }

  return (
    <ManualEntryDialog
      open
      onClose={onClose}
      eyebrow="Ledger Tracking"
      title={`Review Matches for ${renewal.name}`}
      description="Select the posted charges or outgoing transfers that pay this expense. Nothing changes until you save."
      accent={T.accent.primary}
      contentStyle={{ padding: 0, overflow: "hidden", alignContent: "stretch" }}
    >
      <div className="renewal-ledger-drawer" style={style}>
        <div className="renewal-ledger-drawer__scroll">
          <div className="renewal-ledger-summary-tools">
            <div className="renewal-ledger-summary" aria-label="Match summary">
              <div><strong>{groups.linked.length}</strong><span>Linked</span></div>
              <div><strong>{groups.suggested.length}</strong><span>Suggested</span></div>
              {groups.excluded.length > 0 ? <div><strong>{groups.excluded.length}</strong><span>Excluded</span></div> : null}
            </div>
            <RenewalLedgerViewAction hasUnsavedChanges={changed} onViewLedger={onViewLedger} />
          </div>

          {linkBaselineChanged ? (
            <div className="renewal-ledger-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>Ledger links changed while this drawer was open. Close and reopen it before saving.</span>
            </div>
          ) : null}

          {groups.linked.length === 0 && groups.suggested.length === 0 ? (
            <div className="renewal-ledger-empty">
              <Link2 size={20} aria-hidden="true" />
              <div><strong>No Ledger activity linked yet</strong><span>Search below to add a posted charge or outgoing transfer.</span></div>
            </div>
          ) : null}

          {renderGroup({
            id: "linked-ledger-charges",
            title: "Linked Activity",
            description: "Included in confirmed Lifetime Cost.",
            rows: linkedRows,
            state: "linked",
            pageKey: "linked",
            count: groups.linked.length,
            action: groups.linked.length > 0 ? (
              <button type="button" className="renewal-ledger-text-action renewal-ledger-text-action--danger" onClick={() => setConfirmRemoveAll(true)}>
                Remove all links
              </button>
            ) : null,
          })}

          {unavailableLinkedCount > 0 ? (
            <div className="renewal-ledger-note" role="status">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{plural(unavailableLinkedCount, "linked entry")} {unavailableLinkedCount === 1 ? "is" : "are"} unavailable in this Ledger snapshot. The saved relationship is preserved.</span>
            </div>
          ) : null}

          {renderGroup({
            id: "suggested-ledger-charges",
            title: "Suggested Activity",
            description: "Review these before adding them to Lifetime Cost.",
            rows: suggestedRows,
            state: "suggested",
            pageKey: "suggested",
          })}

          {excludedRows.length > 0 ? (
            <details className="renewal-ledger-disclosure">
              <summary>Excluded activity <span>{excludedRows.length}</span></summary>
              <p>Previously rejected for this expense. Select one only if you want to reverse that decision.</p>
              {renderPagedRows(excludedRows, "excluded", "excluded", "excluded activity")}
            </details>
          ) : null}

          <section className="renewal-ledger-search" aria-labelledby="renewal-ledger-search-title">
            <div className="renewal-ledger-search__heading">
              <div>
                <h3 id="renewal-ledger-search-title">Find Ledger activity</h3>
                <p>Posted debits and outgoing transfers can be linked.</p>
              </div>
            </div>
            <label className="renewal-ledger-search__field">
              <span className="sr-only">Search posted Ledger charges</span>
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPageByGroup((current) => ({ ...current, search: 0 }));
                }}
                placeholder="Search name or posted date"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {query ? (
              matchingSearchRows.length > 0 ? (
                <div className="renewal-ledger-search__results">
                  {renderPagedRows(matchingSearchRows, "search", "search", "search results")}
                </div>
              ) : (
                <div className="renewal-ledger-search__none" role="status" aria-live="polite">
                  {alreadyShownMatchesQuery ? "That charge is already shown above." : "No eligible posted Ledger activity matches this search."}
                </div>
              )
            ) : null}
          </section>

          <RenewalLedgerFutureControl
            checked={futureMatchingChecked && !futureApprovalWarning}
            status={futureStatus.status}
            scheduledStartDate={futureStatus.scheduledStartDate}
            warning={futureApprovalWarning}
            disabled={saving}
            onChange={(checked) => setFutureMatchingChecked(futureApprovalWarning ? false : checked)}
          />

          {changeParts.length > 0 ? (
            <div className="renewal-ledger-change-summary" role="status" aria-live="polite">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{changeParts.join("; ")}. Save to apply.</span>
            </div>
          ) : null}

          {error ? (
            <div className="renewal-ledger-error" role="status" aria-live="polite">
              <AlertCircle size={17} aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <div className="renewal-ledger-drawer__footer">
          <Button variant="secondary" size="medium" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="medium" loading={saving} disabled={!canSave} onClick={save}>
            {saveLabel}
          </Button>
        </div>
      </div>

      {confirmRemoveAll ? (
        <RenewalLedgerDecisionDialog
          id="remove-all-ledger-links"
          tone="danger"
          title={`Remove every Ledger link from ${renewal.name}?`}
          description="This removes the saved activity decisions and approved matching rule. The expense will return to schedule estimates."
          cancelLabel="Keep links"
          confirmLabel="Remove all links"
          saving={saving}
          onCancel={() => setConfirmRemoveAll(false)}
          onConfirm={() => {
            setConfirmRemoveAll(false);
            void apply({ removeAll: true });
          }}
        />
      ) : null}

      {confirmReassignment ? (
        <RenewalLedgerDecisionDialog
          id="confirm-ledger-reassignment"
          tone="warning"
          title={`Move ${reassignedIds.length === 1 ? "this entry" : `${reassignedIds.length} entries`} to ${renewal.name}?`}
          description={`${reassignedIds.length === 1 ? "It is" : "They are"} already linked to another recurring expense. That expense will keep its other confirmed activity.`}
          cancelLabel="Keep current expense"
          confirmLabel={`Move ${reassignedIds.length === 1 ? "Entry" : "Entries"}`}
          saving={saving}
          onCancel={() => setConfirmReassignment(false)}
          onConfirm={() => {
            setConfirmReassignment(false);
            void apply();
          }}
        />
      ) : null}
    </ManualEntryDialog>
  );
}
