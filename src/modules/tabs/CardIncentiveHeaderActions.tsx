import { T } from "../constants.js";
import { ChevronUp, Gift, Plus } from "../icons";
import {
  rewardsSectionActionClusterStyle,
  rewardsSectionActionStyle,
} from "./rewardsCompactRecords.js";

interface CardIncentiveHeaderActionsProps {
  hasBrowseableIncentives: boolean;
  showBrowse: boolean;
  onToggleBrowse: () => void;
  openManualAdd: () => void;
}

export default function CardIncentiveHeaderActions({
  hasBrowseableIncentives,
  showBrowse,
  onToggleBrowse,
  openManualAdd,
}: CardIncentiveHeaderActionsProps) {
  return (
    <div style={rewardsSectionActionClusterStyle}>
      {hasBrowseableIncentives ? (
        <button
          type="button"
          onClick={onToggleBrowse}
          aria-expanded={showBrowse}
          style={rewardsSectionActionStyle(T.status.green)}
        >
          {showBrowse ? <ChevronUp size={12} /> : <Gift size={12} />}
          {showBrowse ? "Close" : "Browse"}
        </button>
      ) : null}
      <button
        type="button"
        onClick={openManualAdd}
        style={rewardsSectionActionStyle(T.status.green)}
      >
        <Plus size={12} />
        Add
      </button>
    </div>
  );
}
