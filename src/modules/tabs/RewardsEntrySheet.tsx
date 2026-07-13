import type { ComponentProps } from "react";

import ManualEntryDialog from "../portfolio/ManualEntryDialog.js";

type RewardsEntrySheetProps = Omit<ComponentProps<typeof ManualEntryDialog>, "scope" | "closeLabel">;

export default function RewardsEntrySheet(props: RewardsEntrySheetProps) {
  return (
    <ManualEntryDialog
      {...props}
      scope="rewards"
      closeLabel="Close rewards editor"
    />
  );
}
