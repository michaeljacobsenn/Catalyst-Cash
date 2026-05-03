import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore } = vi.hoisted(() => ({
  dbStore: new Map(),
}));

vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key) => (dbStore.has(key) ? dbStore.get(key) : null)),
    set: vi.fn(async (key, value) => {
      dbStore.set(key, value);
    }),
    del: vi.fn(async (key) => {
      dbStore.delete(key);
    }),
  },
}));

import {
  connectionAccountsOverlap,
  forgetIgnoredPlaidAccountsForConnection,
  getConnections,
  getIgnoredPlaidAccounts,
  rememberIgnoredPlaidAccount,
  resolvePlaidConnectionAccessState,
  saveConnections,
} from "./connectionState.js";

beforeEach(() => {
  dbStore.clear();
});

describe("connectionAccountsOverlap", () => {
  it("matches accounts with the same Plaid account id", () => {
    expect(
      connectionAccountsOverlap(
        [{ plaidAccountId: "acct_123", type: "credit", subtype: "credit card", mask: "4242" }],
        [{ plaidAccountId: "acct_123", type: "credit", subtype: "credit card", mask: "4242" }]
      )
    ).toBe(true);
  });

  it("matches reissued Plaid account ids by account shape", () => {
    expect(
      connectionAccountsOverlap(
        [{ plaidAccountId: "old_acct", type: "depository", subtype: "checking", mask: "2190" }],
        [{ plaidAccountId: "new_acct", type: "depository", subtype: "checking", mask: "2190" }]
      )
    ).toBe(true);
  });

  it("does not merge separate same-bank logins with different account fingerprints", () => {
    expect(
      connectionAccountsOverlap(
        [{ plaidAccountId: "acct_one", type: "depository", subtype: "checking", mask: "1111" }],
        [{ plaidAccountId: "acct_two", type: "depository", subtype: "checking", mask: "2222" }]
      )
    ).toBe(false);
  });

  it("requires at least one account on both sides", () => {
    expect(connectionAccountsOverlap([], [{ type: "credit", subtype: "credit card", mask: "4242" }])).toBe(false);
  });
});

describe("ignored Plaid accounts", () => {
  it("filters deleted accounts from stored connections by Plaid account id", async () => {
    await rememberIgnoredPlaidAccount(
      { plaidAccountId: "acct_deleted", type: "credit", subtype: "credit card", mask: "4242" },
      { id: "item_1", institutionName: "Capital One", institutionId: "ins_capone" }
    );
    await saveConnections([
      {
        id: "item_1",
        institutionName: "Capital One",
        institutionId: "ins_capone",
        accounts: [
          { plaidAccountId: "acct_deleted", type: "credit", subtype: "credit card", mask: "4242" },
          { plaidAccountId: "acct_live", type: "credit", subtype: "credit card", mask: "1111" },
        ],
      },
    ]);

    const connections = await getConnections();
    expect(connections[0].accounts).toEqual([
      expect.objectContaining({ plaidAccountId: "acct_live" }),
    ]);
  });

  it("filters reissued account ids by institution and account fingerprint after restore or reconnect", async () => {
    await rememberIgnoredPlaidAccount(
      { plaidAccountId: "old_acct", type: "credit", subtype: "credit card", mask: "2742", name: "Quicksilver" },
      { id: "old_item", institutionName: "Capital One", institutionId: "ins_128026" }
    );
    await saveConnections([
      {
        id: "new_item",
        institutionName: "Capital One",
        institutionId: "ins_128026",
        accounts: [
          { plaidAccountId: "new_acct", name: "Quicksilver", type: "credit", subtype: "credit card", mask: "2742" },
          { plaidAccountId: "savor_acct", name: "Savor", type: "credit", subtype: "credit card", mask: "9999" },
        ],
      },
    ]);

    const connections = await getConnections();
    expect(connections[0].accounts.map(account => account.plaidAccountId)).toEqual(["savor_acct"]);
  });

  it("forgets ignored accounts that are explicitly selected during a fresh relink", async () => {
    await rememberIgnoredPlaidAccount(
      { plaidAccountId: "old_acct", type: "credit", subtype: "credit card", mask: "2742", name: "Quicksilver" },
      { id: "old_item", institutionName: "Capital One", institutionId: "ins_128026" }
    );

    const result = await forgetIgnoredPlaidAccountsForConnection({
      id: "new_item",
      institutionName: "Capital One",
      institutionId: "ins_128026",
      accounts: [
        { plaidAccountId: "new_acct", name: "Quicksilver", type: "credit", subtype: "credit card", mask: "2742" },
      ],
    });

    expect(result.removed).toEqual([expect.objectContaining({ plaidAccountId: "old_acct" })]);
    expect(await getIgnoredPlaidAccounts()).toEqual([]);
  });
});

describe("disconnected Plaid items", () => {
  it("does not suppress a stored connection with accounts when a stale disconnected marker exists", async () => {
    dbStore.set("plaid-connections", [
      {
        id: "item_live",
        institutionName: "Capital One",
        accounts: [{ plaidAccountId: "acct_live", type: "credit", subtype: "credit card", mask: "2742" }],
      },
    ]);
    dbStore.set("plaid-disconnected-item-ids", ["item_live", "item_old"]);

    const connections = await getConnections();

    expect(connections).toEqual([
      expect.objectContaining({
        id: "item_live",
        accounts: [expect.objectContaining({ plaidAccountId: "acct_live" })],
      }),
    ]);
    expect(dbStore.get("plaid-disconnected-item-ids")).toEqual(["item_old"]);
  });

  it("clears stale disconnected markers when saving active connections", async () => {
    dbStore.set("plaid-disconnected-item-ids", ["item_live", "item_old"]);

    await saveConnections([
      {
        id: "item_live",
        institutionName: "Capital One",
        accounts: [{ plaidAccountId: "acct_live", type: "credit", subtype: "credit card", mask: "2742" }],
      },
    ]);

    expect(dbStore.get("plaid-disconnected-item-ids")).toEqual(["item_old"]);
  });
});

describe("resolvePlaidConnectionAccessState", () => {
  it("keeps the user-selected free connection active when it remains valid", () => {
    const connections = [
      { id: "conn_1", institutionName: "Alpha Bank", lastSync: "2026-04-10T12:00:00.000Z" },
      { id: "conn_2", institutionName: "Beta Bank", lastSync: "2026-04-09T12:00:00.000Z" },
    ];

    const state = resolvePlaidConnectionAccessState(connections, {
      gatingEnforced: true,
      tier: "free",
      limit: 1,
      preferredId: "conn_2",
    });

    expect(state.activeFreeConnectionId).toBe("conn_2");
    expect(state.pausedConnectionIds).toEqual(["conn_1"]);
    expect(state.syncableConnectionIds).toEqual(["conn_2"]);
    expect(state.connectionsChanged).toBe(true);
  });

  it("falls back to the best eligible connection when no preferred connection is stored", () => {
    const connections = [
      { id: "conn_old", institutionName: "Zeta Bank", lastSync: "2026-04-01T12:00:00.000Z" },
      { id: "conn_best", institutionName: "Alpha Bank", lastSync: "2026-04-15T12:00:00.000Z" },
      { id: "conn_reconnect", institutionName: "Beta Bank", lastSync: "2026-04-16T12:00:00.000Z", _needsReconnect: true },
    ];

    const state = resolvePlaidConnectionAccessState(connections, {
      gatingEnforced: true,
      tier: "free",
      limit: 1,
      preferredId: null,
    });

    expect(state.activeFreeConnectionId).toBe("conn_best");
    expect(state.syncableConnectionIds).toEqual(["conn_best"]);
    expect(state.pausedConnectionIds).toEqual(["conn_old", "conn_reconnect"]);
  });

  it("does not pause connections when free-tier gating is not active", () => {
    const connections = [
      { id: "conn_1", institutionName: "Alpha Bank", lastSync: "2026-04-15T12:00:00.000Z" },
      { id: "conn_2", institutionName: "Beta Bank", lastSync: "2026-04-14T12:00:00.000Z" },
    ];

    const state = resolvePlaidConnectionAccessState(connections, {
      gatingEnforced: false,
      tier: "free",
      limit: 1,
      preferredId: "conn_2",
    });

    expect(state.activeFreeConnectionId).toBe(null);
    expect(state.syncableConnectionIds).toEqual(["conn_1", "conn_2"]);
    expect(state.pausedConnectionIds).toEqual([]);
    expect(state.connectionsChanged).toBe(false);
  });
});
