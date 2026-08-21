export function buildPlaidFailedItem({
  itemId,
  providerError,
  fallbackMessage,
}) {
  return {
    itemId,
    errorCode: providerError?.errorCode,
    errorType: providerError?.errorType,
    reconnectRequired: Boolean(providerError?.reconnectRequired),
    message: providerError?.displayMessage || fallbackMessage,
  };
}

export function buildPlaidSyncOutcome({
  syncedItemIds,
  failedItems,
  ...additional
}) {
  if (syncedItemIds.length > 0) {
    return {
      status: 200,
      payload: {
        success: true,
        partial: failedItems.length > 0,
        syncedItemIds,
        failedItems,
        ...additional,
      },
    };
  }

  const reconnectRequiredItemIds = failedItems
    .filter((item) => item.reconnectRequired)
    .map((item) => item.itemId);
  const allReconnectRequired =
    failedItems.length > 0 && reconnectRequiredItemIds.length === failedItems.length;
  return {
    status: allReconnectRequired ? 409 : 500,
    payload: {
      error: allReconnectRequired ? "reconnect_required" : "sync_failed",
      failedItems,
      reconnectRequiredItemIds,
    },
  };
}

export function buildPlaidSyncResponse(outcome, headers) {
  return new Response(JSON.stringify(outcome.payload), {
    status: outcome.status,
    headers,
  });
}
