import { useEffect, useState } from "react";

export const TRANSACTION_SEARCH_DEBOUNCE_MS = 180;

export function useDebouncedTransactionSearch(searchQuery: string) {
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState(searchQuery);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setDebouncedSearchQuery("");
      return;
    }
    const handle = window.setTimeout(() => setDebouncedSearchQuery(searchQuery), TRANSACTION_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [searchQuery]);

  return debouncedSearchQuery;
}
