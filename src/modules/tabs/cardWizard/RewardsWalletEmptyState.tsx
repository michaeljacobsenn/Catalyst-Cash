import type { Card as PortfolioCard } from "../../../types/index.js";
import EmptyState from "../../components/EmptyState.js";
import EmptyStateTopAnchor, { EMPTY_STATE_FLUSH_TOP_PADDING } from "../../components/EmptyStateTopAnchor.js";
import { Gift } from "../../icons";
import RewardsActionPanel, { type RewardsEntrySelection } from "../RewardsActionPanel.js";

interface RewardsWalletEmptyStateProps {
  cards: PortfolioCard[];
  onAddCard?: () => void;
  onEntryRequest: (selection: RewardsEntrySelection) => void;
}

export default function RewardsWalletEmptyState({
  cards,
  onAddCard,
  onEntryRequest,
}: RewardsWalletEmptyStateProps) {
  return (
    <div data-rewards-wallet-empty-state="true">
      <EmptyStateTopAnchor>
        <EmptyState
          icon={Gift}
          variant="firstUse"
          glowTone="purple"
          iconFrame={false}
          topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
          title="Build Your Rewards Wallet"
          description="Add bonuses, offers, points, or incentives to track their value, progress, and deadlines in one place."
          action={(
            <RewardsActionPanel
              cards={cards}
              launcherVariant="empty"
              onSelect={onEntryRequest}
              {...(onAddCard ? { onAddCard } : {})}
            />
          )}
          teachingHint="Manual tracking stays free. Pro adds catalog browsing with in-context evidence status."
        />
      </EmptyStateTopAnchor>
    </div>
  );
}
