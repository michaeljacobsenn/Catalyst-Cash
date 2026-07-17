import { useCallback, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { requestImportantAutoBackup } from "../../autoBackupSignals.js";
import {
  buildRelationshipFromEvidence,
  createRelationship,
  removeRenewalLedgerRelationship,
} from "../../renewalLedgerLinks/actions.js";
import type {
  DetectedRenewalSuggestion,
  RenewalLedgerTransaction,
} from "../../renewalLedgerLinks/types.js";

interface CreateDetectedRenewalCommand {
  renewal: Renewal;
  suggestion: DetectedRenewalSuggestion;
  transactions: RenewalLedgerTransaction[];
  nextRenewals: Renewal[];
  approveFuture?: boolean;
}

interface DetectedRenewalCreationDependencies {
  createRelationship: typeof createRelationship;
  removeRelationship: typeof removeRenewalLedgerRelationship;
  requestBackup: typeof requestImportantAutoBackup;
}

const DEFAULT_DEPENDENCIES: DetectedRenewalCreationDependencies = {
  createRelationship,
  removeRelationship: removeRenewalLedgerRelationship,
  requestBackup: requestImportantAutoBackup,
};

export async function persistDetectedRenewalCommand(
  command: CreateDetectedRenewalCommand,
  persistRenewals: (renewals: Renewal[]) => Promise<void>,
  dependencies: DetectedRenewalCreationDependencies = DEFAULT_DEPENDENCIES
) {
  const relationship = buildRelationshipFromEvidence({
    renewal: command.renewal,
    suggestion: command.suggestion,
    transactions: command.transactions,
    approveFuture: command.approveFuture ?? true,
  });
  await dependencies.createRelationship(relationship, { requestBackup: false });
  try {
    await persistRenewals(command.nextRenewals);
  } catch (renewalError) {
    await dependencies.removeRelationship(
      String(command.renewal.id || ""),
      { requestBackup: false }
    ).catch(() => undefined);
    throw renewalError;
  }
  dependencies.requestBackup("renewal-ledger-link-changed");
  return command.renewal;
}

export function useDetectedRenewalCreation(
  persistRenewals: (renewals: Renewal[]) => Promise<void>
) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clearError = useCallback(() => setError(null), []);

  const createDetectedRenewal = useCallback(async ({
    renewal,
    suggestion,
    transactions,
    nextRenewals,
    approveFuture = true,
  }: CreateDetectedRenewalCommand) => {
    setSaving(true);
    setError(null);
    try {
      return await persistDetectedRenewalCommand({ renewal, suggestion, transactions, nextRenewals, approveFuture }, persistRenewals);
    } catch (creationError) {
      const message = creationError instanceof Error
        ? creationError.message
        : "Catalyst could not save this expense and its Ledger links.";
      setError(message);
      throw creationError;
    } finally {
      setSaving(false);
    }
  }, [persistRenewals]);

  return {
    createDetectedRenewal,
    saving,
    error,
    clearError,
  };
}
