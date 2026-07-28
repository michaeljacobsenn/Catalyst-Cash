import { beforeEach, describe, expect, it, vi } from "vitest";

const trackPlaidTelemetry = vi.fn(async () => true);
const getSubscriptionState = vi.fn(async () => ({ tier: "pro" }));
const isGatingEnforced = vi.fn(() => false);
const getConnections = vi.fn(async () => []);

vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => false,
  },
  registerPlugin: vi.fn(() => ({})),
}));

vi.mock("./autoBackupSignals.js", () => ({ requestImportantAutoBackup: vi.fn() }));
vi.mock("./api.js", () => ({ batchCategorizeTransactions: vi.fn(async () => []) }));
vi.mock("./backendUrl.js", () => ({ getBackendUrl: () => "https://api.test" }));
vi.mock("./valueMoments.js", () => ({ recordFirstBankConnectionValue: vi.fn(async () => {}) }));
vi.mock("./identitySession.js", () => ({
  buildIdentityHeaders: vi.fn(async () => ({})),
  clearIdentitySession: vi.fn(),
}));
vi.mock("./logger.js", () => ({
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("./funnelAnalytics.js", () => ({
  trackPlaidTelemetry,
  trackSupportEvent: vi.fn(async () => {}),
}));
vi.mock("./subscription.js", () => ({
  getSubscriptionState,
  INSTITUTION_LIMITS: { free: 1, pro: 8 },
  isGatingEnforced,
}));
vi.mock("./utils.js", () => ({ db: { get: vi.fn(), set: vi.fn(), del: vi.fn() } }));
vi.mock("./plaid/connectionState.js", () => ({
  FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS: 0,
  PLAID_MANUAL_SYNC_COOLDOWNS: {},
  connectionAccountsOverlap: vi.fn(() => false),
  dedupeConnectionAccounts: vi.fn((accounts = []) => accounts),
  filterIgnoredPlaidConnectionAccounts: vi.fn((connection = {}) => connection.accounts || []),
  forgetIgnoredPlaidAccountsForConnection: vi.fn(async () => ({ removed: [], next: [] })),
  forgetDisconnectedPlaidItemId: vi.fn(async () => {}),
  getConnections,
  getDisconnectedPlaidItemIds: vi.fn(async () => new Set()),
  getIgnoredPlaidAccounts: vi.fn(async () => []),
  getPreferredFreeConnectionId: vi.fn(async () => null),
  getPreferredFreeConnectionSwitchCooldownRemaining: vi.fn(async () => 0),
  rememberIgnoredPlaidAccount: vi.fn(async () => {}),
  rememberDisconnectedPlaidItemId: vi.fn(async () => {}),
  resolvePlaidConnectionAccessState: vi.fn(() => ({ healthy: [], broken: [] })),
  saveConnections: vi.fn(async () => {}),
  setPreferredFreeConnectionId: vi.fn(async () => {}),
  shouldEnforcePreferredFreeConnectionSwitchCooldown: vi.fn(() => false),
}));

const { configurePlaidLinkRuntime, connectBank, openPlaidLink, reconnectBank } = await import("./plaid/link.js");
const { isExternalFlowActive, resetExternalFlowGuardsForTest } = await import("./externalFlowGuard.js");

function installPlaidWindow() {
  let config = null;
  const handler = {
    open: vi.fn(),
    exit: vi.fn(),
    destroy: vi.fn(),
  };
  const create = vi.fn((nextConfig) => {
    config = nextConfig;
    return handler;
  });
  vi.stubGlobal("window", {
    Plaid: { create },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    location: { href: "https://app.test/settings" },
  });
  return {
    create,
    handler,
    getConfig: () => config,
  };
}

function installPlaidBackendFetch() {
  const fetchMock = vi.fn(async (input) => {
    const url = String(input);
    if (url.endsWith("/plaid/items")) {
      return new Response(JSON.stringify({ count: 0, items: [] }), { status: 200 });
    }
    if (url.endsWith("/plaid/link-token")) {
      return new Response(JSON.stringify({ link_token: "link-token-test" }), { status: 200 });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Plaid Link telemetry", () => {
  beforeEach(() => {
    resetExternalFlowGuardsForTest();
    vi.clearAllMocks();
    getSubscriptionState.mockResolvedValue({ tier: "pro" });
    isGatingEnforced.mockReturnValue(false);
    getConnections.mockResolvedValue([]);
    configurePlaidLinkRuntime({ scheduleInitialPlaidConnectionSync: vi.fn() });
    installPlaidBackendFetch();
  });

  it("emits plaid_link_started when Link is initiated", async () => {
    const fetchMock = installPlaidBackendFetch();
    const plaid = installPlaidWindow();
    const linkPromise = openPlaidLink();

    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());
    expect(isExternalFlowActive()).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/plaid\/items$/),
      expect.objectContaining({ method: "POST" })
    );
    expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_link_started", {
      tier: "pro",
      surface: "plaid_link",
      reconnect: false,
      existingConnectionCount: 0,
    });

    plaid.getConfig().onSuccess("public-token-secret", {
      institution: { institution_id: "ins_109508", name: "Safe Bank" },
      accounts: [],
    });
    await linkPromise;
    expect(isExternalFlowActive(Date.now() + 4_001)).toBe(false);
  });

  it("emits plaid_link_succeeded with safe success fields only", async () => {
    const plaid = installPlaidWindow();
    const linkPromise = openPlaidLink();
    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());

    plaid.getConfig().onSuccess("public-token-secret", {
      institution: { institution_id: "ins_109508", name: "Sensitive Bank Name" },
      accounts: [
        { id: "acct-secret-1", name: "Checking", mask: "1234" },
        { id: "acct-secret-2", official_name: "Official Savings", mask: "5678" },
      ],
    });

    await expect(linkPromise).resolves.toMatchObject({
      publicToken: "public-token-secret",
    });
    expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_link_succeeded", {
      tier: "pro",
      surface: "plaid_link",
      reconnect: false,
      institutionId: "ins_109508",
      accountCountBucket: "2-3",
    });
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("acct-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("Checking");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("1234");
  });

  it("emits a generic plaid_link_exited event after issuer-specific known-issue retirement", async () => {
    const plaid = installPlaidWindow();
    const linkPromise = openPlaidLink({ replaceItemId: "item-reconnect-secret" });
    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());

    plaid.getConfig().onExit(
      { error_code: "INSTITUTION_NOT_RESPONDING", error_type: "INSTITUTION_ERROR" },
      {
        institution: { institution_id: "ins_56", name: "Discover" },
        account: { id: "acct-secret", name: "Checking", mask: "1234" },
      }
    );

    await expect(linkPromise).rejects.toThrow("Plaid Link exited");
    expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_link_exited", {
      tier: "pro",
      surface: "reconnect",
      reconnect: true,
      institutionId: "ins_56",
      errorCode: "INSTITUTION_NOT_RESPONDING",
      errorType: "INSTITUTION_ERROR",
      knownIssue: false,
    });
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("item-reconnect-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("acct-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("1234");
  });

  it("does not let telemetry failure break Link success", async () => {
    trackPlaidTelemetry.mockRejectedValueOnce(new Error("telemetry unavailable"));
    const plaid = installPlaidWindow();
    const linkPromise = openPlaidLink();
    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());

    plaid.getConfig().onSuccess("public-token-secret", {
      institution: { institution_id: "ins_109508" },
      accounts: [],
    });

    await expect(linkPromise).resolves.toMatchObject({
      publicToken: "public-token-secret",
    });
  });

  it("uses one generated linkAttemptId for link-token creation and exchange", async () => {
    const bodies = {};
    const fetchMock = vi.fn(async (input, init = {}) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body || "{}"));
      if (url.endsWith("/plaid/items")) {
        return new Response(JSON.stringify({ count: 0, items: [] }), { status: 200 });
      }
      if (url.endsWith("/plaid/link-token")) {
        bodies.linkToken = body;
        return new Response(JSON.stringify({ link_token: "link-token-test" }), { status: 200 });
      }
      if (url.endsWith("/plaid/exchange")) {
        bodies.exchange = body;
        return new Response(JSON.stringify({ item_id: "item-attempt-test" }), { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const plaid = installPlaidWindow();

    const linkPromise = connectBank();
    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());
    plaid.getConfig().onSuccess("public-token-secret", {
      institution: { institution_id: "ins_109508", name: "Safe Bank" },
      accounts: [],
    });

    await expect(linkPromise).resolves.toMatchObject({ id: "item-attempt-test" });
    expect(bodies.linkToken?.linkAttemptId).toEqual(expect.any(String));
    expect(bodies.exchange).toMatchObject({
      publicToken: "public-token-secret",
      linkAttemptId: bodies.linkToken.linkAttemptId,
    });
  });

  it("emits plaid_limit_blocked when the client blocks Link for an institution cap", async () => {
    getSubscriptionState.mockResolvedValue({ tier: "free" });
    isGatingEnforced.mockReturnValue(true);
    getConnections.mockResolvedValue([{ id: "item-existing-secret", institutionName: "Existing Bank" }]);
    const plaid = installPlaidWindow();

    await expect(openPlaidLink()).rejects.toThrow("Institution limit reached");

    expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_limit_blocked", {
      tier: "free",
      limit: 1,
      existingConnectionCount: 1,
      source: "client",
      surface: "plaid_link",
    });
    expect(plaid.create).not.toHaveBeenCalled();
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("item-existing-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("Existing Bank");
  });

  it("does not let limit-block telemetry failure change the client block", async () => {
    trackPlaidTelemetry.mockRejectedValueOnce(new Error("telemetry unavailable"));
    getSubscriptionState.mockResolvedValue({ tier: "free" });
    isGatingEnforced.mockReturnValue(true);
    getConnections.mockResolvedValue([{ id: "item-existing-secret" }]);
    const plaid = installPlaidWindow();

    await expect(openPlaidLink()).rejects.toThrow("Institution limit reached");

    expect(plaid.create).not.toHaveBeenCalled();
  });

  it("reconnects the existing Item in update mode without exchanging a public token", async () => {
    const itemId = "item-reconnect-existing";
    getConnections.mockResolvedValue([
      {
        id: itemId,
        institutionId: "ins_109508",
        accounts: [],
        _needsReconnect: true,
      },
    ]);
    const fetchMock = installPlaidBackendFetch();
    const plaid = installPlaidWindow();

    const reconnectPromise = reconnectBank({
      id: itemId,
      institutionId: "ins_109508",
      accounts: [],
      _needsReconnect: true,
    });

    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());
    plaid.getConfig().onSuccess("update-mode-public-token", {
      institution: { institution_id: "ins_109508", name: "Safe Bank" },
      accounts: [],
    });

    await expect(reconnectPromise).resolves.toMatchObject({ id: itemId });

    const linkTokenCall = fetchMock.mock.calls.find(([input]) =>
      String(input).endsWith("/plaid/link-token")
    );
    expect(linkTokenCall).toBeDefined();
    expect(JSON.parse(String(linkTokenCall[1]?.body || "{}"))).toMatchObject({
      replaceItemId: itemId,
      linkAttemptId: expect.any(String),
    });
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).endsWith("/plaid/exchange"))
    ).toBe(false);
  });

  it("emits plaid_reconnect_started and plaid_reconnect_succeeded with safe fields", async () => {
    getSubscriptionState.mockResolvedValue({ tier: "pro" });
    getConnections.mockResolvedValue([
      {
        id: "item-reconnect-secret",
        institutionId: "ins_109508",
        accounts: [{ plaidAccountId: "acct-old-secret" }],
        _needsReconnect: true,
      },
    ]);
    const plaid = installPlaidWindow();
    const reconnectPromise = reconnectBank({
      id: "item-reconnect-secret",
      institutionId: "ins_109508",
      lastSync: "2026-04-10T12:00:00.000Z",
      accounts: [{ plaidAccountId: "acct-old-secret", name: "Sensitive Checking", mask: "1234" }],
      _needsReconnect: true,
    });

    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());
    plaid.getConfig().onSuccess("public-token-secret", {
      institution: { institution_id: "ins_109508", name: "Sensitive Bank Name" },
      accounts: [
        { id: "acct-secret-1", name: "Checking", official_name: "Official Checking", mask: "1234" },
        { id: "acct-secret-2", name: "Savings", mask: "5678" },
      ],
    });

    await expect(reconnectPromise).resolves.toBeTruthy();
    await vi.waitFor(() => {
      expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_reconnect_started", expect.objectContaining({
        tier: "pro",
        surface: "settings",
        institutionIdKnown: true,
        institutionId: "ins_109508",
        accountCountBucket: "1",
      }));
      expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_reconnect_succeeded", expect.objectContaining({
        tier: "pro",
        surface: "settings",
        institutionIdKnown: true,
        institutionId: "ins_109508",
        accountCountBucket: "2-3",
        durationBucket: expect.any(String),
      }));
    });
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("item-reconnect-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("acct-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("Sensitive Checking");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("1234");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("2026-04-10");
  });

  it("emits generic plaid_reconnect_failed fields after issuer-specific known-issue retirement", async () => {
    getSubscriptionState.mockResolvedValue({ tier: "pro" });
    const plaid = installPlaidWindow();
    const onError = vi.fn();
    const reconnectPromise = reconnectBank(
      {
        id: "item-reconnect-secret",
        institutionId: "ins_56",
        accounts: [{ plaidAccountId: "acct-old-secret", name: "Sensitive Checking", mask: "1234" }],
        _needsReconnect: true,
      },
      undefined,
      onError
    );

    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());
    plaid.getConfig().onExit(
      {
        error_code: "INSTITUTION_NOT_RESPONDING",
        error_type: "INSTITUTION_ERROR",
        error_message: "Sensitive account acct-old-secret failed",
      },
      {
        institution: { institution_id: "ins_56", name: "Discover" },
        account: { id: "acct-secret", name: "Checking", mask: "1234" },
      }
    );

    await expect(reconnectPromise).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_reconnect_failed", expect.objectContaining({
        tier: "pro",
        surface: "settings",
        institutionIdKnown: true,
        institutionId: "ins_56",
        accountCountBucket: "1",
        durationBucket: expect.any(String),
        errorCode: "INSTITUTION_NOT_RESPONDING",
        errorType: "INSTITUTION_ERROR",
        retryable: false,
        knownIssue: false,
      }));
    });
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("item-reconnect-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("acct-old-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("Sensitive account");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("Checking");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("1234");
  });

  it("does not let reconnect telemetry failure affect reconnect success", async () => {
    trackPlaidTelemetry.mockRejectedValueOnce(new Error("telemetry unavailable"));
    getSubscriptionState.mockResolvedValue({ tier: "pro" });
    getConnections.mockResolvedValue([
      {
        id: "item-reconnect-secret",
        institutionId: "ins_109508",
        accounts: [],
        _needsReconnect: true,
      },
    ]);
    const plaid = installPlaidWindow();
    const reconnectPromise = reconnectBank({
      id: "item-reconnect-secret",
      institutionId: "ins_109508",
      accounts: [],
      _needsReconnect: true,
    });

    await vi.waitFor(() => expect(plaid.create).toHaveBeenCalled());
    plaid.getConfig().onSuccess("public-token-secret", {
      institution: { institution_id: "ins_109508" },
      accounts: [],
    });

    await expect(reconnectPromise).resolves.toBeTruthy();
  });
});
