import { useEffect, type ReactNode } from "react";

import { useAudit } from "./AuditContext.js";
import { useBudget } from "./BudgetContext.js";
import { useSettings } from "./SettingsContext.js";

interface BudgetDemoBridgeProps {
  children?: ReactNode;
}

export function BudgetDemoBridge({ children }: BudgetDemoBridgeProps) {
  const { current } = useAudit();
  const { setDemoBudgetInputs } = useBudget();
  const { financialConfig } = useSettings();
  const isDemoBudget = Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig);
  const currentAuditCategories = current?.parsed?.categories ?? null;

  useEffect(() => {
    setDemoBudgetInputs({
      isDemoBudget,
      currentAuditCategories,
    });
    return () => {
      setDemoBudgetInputs(null);
    };
  }, [currentAuditCategories, isDemoBudget, setDemoBudgetInputs]);

  return <>{children}</>;
}
