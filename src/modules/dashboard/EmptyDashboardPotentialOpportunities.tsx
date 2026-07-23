import PotentialOpportunitiesSurface from "../potentialOpportunities/PotentialOpportunitiesSurface.js";
import type { PotentialOpportunityItem } from "../potentialOpportunities/model.js";
import type { usePotentialOpportunities } from "../potentialOpportunities/usePotentialOpportunities.js";

export default function EmptyDashboardPotentialOpportunities({
  opportunities,
  privacyMode,
  proEnabled,
  hasRealizedProof,
  onAction,
}: {
  opportunities: ReturnType<typeof usePotentialOpportunities> | undefined;
  privacyMode: boolean;
  proEnabled: boolean;
  hasRealizedProof: boolean;
  onAction: ((item: PotentialOpportunityItem) => void | Promise<void>) | undefined;
}) {
  const show = Boolean(
    onAction && opportunities &&
    !opportunities.loading && !opportunities.excludedDemo &&
    (
      opportunities.items.length || opportunities.recentlySnoozedItem || opportunities.recentlyNotRelevantItem ||
      opportunities.dismissedItems.length || opportunities.notRelevantItems?.length || opportunities.unavailable ||
      opportunities.preferenceError || opportunities.sourceError
    )
  );
  if (!show || !opportunities || !onAction) return null;

  return (
    <section className="fade-in slide-up" style={{ animationDelay: "110ms", marginBottom: 10 }}>
      <PotentialOpportunitiesSurface
        items={opportunities.items}
        dismissedItems={opportunities.dismissedItems}
        notRelevantItems={opportunities.notRelevantItems}
        recentlySnoozedItem={opportunities.recentlySnoozedItem}
        recentlyNotRelevantItem={opportunities.recentlyNotRelevantItem}
        loading={opportunities.loading}
        excludedDemo={opportunities.excludedDemo}
        privacyMode={privacyMode}
        tier={proEnabled ? "pro" : "free"}
        hasRealizedProof={hasRealizedProof}
        sourceTypes={opportunities.sourceTypes}
        sourceCountBucket={opportunities.sourceCountBucket}
        onAction={onAction}
        onDismiss={(item) => void opportunities.dismissOpportunity(item)}
        onNotRelevant={(item) => void opportunities.markNotRelevantOpportunity(item)}
        onUndoSnooze={opportunities.restoreDismissedOpportunity}
        onRestoreSnoozed={opportunities.restoreDismissedOpportunity}
        onRestoreAllSnoozed={opportunities.restoreDismissedOpportunities}
        onRestoreNotRelevant={opportunities.restoreNotRelevantOpportunity}
        onRestoreAllNotRelevant={opportunities.restoreNotRelevantOpportunities}
        onUndoNotRelevant={opportunities.restoreNotRelevantOpportunity}
        onRestoredOpportunityConsumed={opportunities.consumeRestoredOpportunityPin}
        unavailable={opportunities.unavailable}
        preferenceError={opportunities.preferenceError}
        onRetryPreferences={opportunities.retryPreferences}
        onResetPreferences={opportunities.resetPreferences}
        sourceError={opportunities.sourceError}
        onRetrySources={opportunities.retrySources}
      />
    </section>
  );
}
