import { useEffect, useState } from "react";

import type { Card } from "../../types/index.js";
import { getConnections } from "../plaid/connectionState.js";

interface PlaidConnectionLike {
  id?: string;
  _needsReconnect?: boolean;
}

/**
 * The set of Plaid connection ids that currently need reconnection. Every card
 * surface must resolve balances with this set (see cardBalances.ts) so a
 * needs-reconnect card falls back to its manual balance instead of a stale live
 * balance. Kept in one hook so widgets and sections cannot drift apart.
 *
 * `cards` is only used as a refresh signal: connection health can change when
 * the portfolio changes, so re-reading connections then keeps the set current.
 */
export function usePlaidReconnectConnectionIds(cards?: Card[]): Set<string> {
  const [reconnectConnectionIds, setReconnectConnectionIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    getConnections()
      .then((connections = []) => {
        if (!active) return;
        const nextIds = new Set(
          (connections as Array<PlaidConnectionLike | undefined>)
            .filter((connection) => connection?._needsReconnect)
            .map((connection) => String(connection?.id || "").trim())
            .filter(Boolean),
        );
        setReconnectConnectionIds((previous) => {
          if (previous.size === nextIds.size && [...previous].every((id) => nextIds.has(id))) {
            return previous;
          }
          return nextIds;
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cards]);

  return reconnectConnectionIds;
}
