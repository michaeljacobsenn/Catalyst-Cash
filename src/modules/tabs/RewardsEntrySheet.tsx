import type { ComponentProps } from "react";

import ManualEntryDialog from "../portfolio/ManualEntryDialog.js";

type RewardsEntrySheetProps = Omit<ComponentProps<typeof ManualEntryDialog>, "scope">;

export default function RewardsEntrySheet({
  closeLabel = "Close rewards editor",
  ...props
}: RewardsEntrySheetProps) {
  return (
    <ManualEntryDialog
      {...props}
      scope="rewards"
      closeLabel={closeLabel}
    />
  );
}
