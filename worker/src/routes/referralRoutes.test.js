import { afterEach, describe, expect, it, vi } from "vitest";
import { handleReferralRoute, MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT } from "./referralRoutes.js";

function isoHoursAgo(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function sqlHoursAgo(hours) {
  return isoHoursAgo(hours).slice(0, 19).replace("T", " ");
}

class ReferralD1 {
  constructor() {
    this.referrals = [];
    this.redemptions = [];
    this.rewards = [];
    this.offerCodes = [];
    this.nextId = 1;
  }

  async exec() {}

  prepare(sql) {
    const db = this;
    return {
      bind(...params) {
        return {
          async first() {
            return db.selectOne(sql, params);
          },
          async run() {
            const changes = db.write(sql, params);
            return { success: true, meta: { changes: changes ?? 1 } };
          },
        };
      },
    };
  }

  selectOne(sql, params) {
    const results = this.select(sql, params);
    return results[0] || null;
  }

  select(sql, params) {
    if (sql.includes("FROM referrals WHERE code = ?")) {
      const row = this.referrals.find((entry) => entry.code === params[0]);
      if (!row) return [];
      if (sql.trim().startsWith("SELECT owner_device_id FROM")) return [{ owner_device_id: row.owner_device_id }];
      return [row];
    }

    if (sql.includes("SELECT code FROM referrals WHERE")) {
      const row = this.referrals.find((entry) => matchesIdentity(entry, "owner", sql, params));
      return row ? [{ code: row.code }] : [];
    }

    if (sql.includes("COUNT(*) as cnt FROM referral_redemptions")) {
      const [code, status] = [params[0], sql.includes("status = 'confirmed'") ? "confirmed" : "pending"];
      const cnt = this.redemptions.filter((entry) => entry.code === code && entry.status === status).length;
      return [{ cnt }];
    }

    if (sql.includes("FROM referral_offer_codes")) {
      let rows = [...this.offerCodes];
      if (sql.includes("status = 'available'")) {
        rows = rows.filter((entry) => entry.plan === params[0] && entry.status === "available");
      } else if (sql.includes("status = 'issued'")) {
        rows = rows.filter((entry) => {
          const actorId = params[0];
          const revenueCatAppUserId = params[1];
          return entry.status === "issued" && Boolean(
            (actorId && entry.issued_to_actor_id === actorId) ||
            (revenueCatAppUserId && entry.issued_to_rc_app_user_id === revenueCatAppUserId)
          );
        });
      } else if (sql.includes("status IN ('issued', 'redeemed')")) {
        rows = rows.filter((entry) => {
          const actorId = params[0];
          const revenueCatAppUserId = params[1];
          return ["issued", "redeemed"].includes(entry.status) && Boolean(
            (actorId && entry.issued_to_actor_id === actorId) ||
            (revenueCatAppUserId && entry.issued_to_rc_app_user_id === revenueCatAppUserId)
          );
        });
      }
      const descending = sql.includes("ORDER BY issued_at DESC");
      return rows.sort((a, b) => descending ? b.id - a.id : a.id - b.id).slice(0, 1);
    }

    if (sql.includes("FROM referral_rewards")) {
      const inClause = sql.match(/status IN \(([^)]+)\)/);
      const matchesStatus = inClause
        ? (() => {
            const statuses = inClause[1].split(",").map((part) => part.trim().replace(/'/g, ""));
            return (entry) => statuses.includes(entry.status);
          })()
        : (() => {
            const status = sql.includes("status = 'granted'")
              ? "granted"
              : sql.includes("status = 'code_issued'")
                ? "code_issued"
                : sql.includes("status = 'granting'")
                  ? "granting"
                  : "earned";
            return (entry) => entry.status === status;
          })();
      const matches = this.rewards.filter((entry) => {
        if (!matchesStatus(entry)) return false;
        const actorId = params[0];
        const revenueCatAppUserId = params[1];
        return Boolean(
          (actorId && entry.beneficiary_actor_id === actorId) ||
          (revenueCatAppUserId && entry.beneficiary_revenuecat_app_user_id === revenueCatAppUserId)
        );
      });
      if (sql.includes("COUNT(*) as cnt")) return [{ cnt: matches.length }];
      return matches.slice(0, 1);
    }

    if (sql.includes("FROM referral_redemptions")) {
      const status = sql.includes("status = 'pending'")
        ? "pending"
        : sql.includes("status = 'confirmed'")
          ? "confirmed"
          : null;
      const row = this.redemptions.find((entry) => {
        if (status && entry.status !== status) return false;
        return matchesIdentity(entry, "referee", sql, params);
      });
      return row ? [row] : [];
    }

    return [];
  }

  write(sql, params) {
    if (sql.includes("INSERT INTO referrals")) {
      const [code, deviceId, actorId, revenueCatAppUserId] = params;
      this.referrals.push({
        code,
        owner_device_id: deviceId,
        owner_actor_id: actorId,
        owner_revenuecat_app_user_id: revenueCatAppUserId,
      });
      return;
    }

    if (sql.includes("UPDATE referrals SET owner_actor_id")) {
      const [actorId, revenueCatAppUserId, code] = params;
      this.referrals = this.referrals.map((entry) =>
        entry.code === code
          ? {
              ...entry,
              owner_actor_id: entry.owner_actor_id || actorId,
              owner_revenuecat_app_user_id: entry.owner_revenuecat_app_user_id || revenueCatAppUserId,
            }
          : entry
      );
      return;
    }

    if (sql.includes("INSERT INTO referral_redemptions")) {
      const [code, deviceId, actorId, revenueCatAppUserId, refereeCode] = params;
      this.redemptions.push({
        id: this.nextId++,
        code,
        referee_device_id: deviceId,
        referee_actor_id: actorId,
        referee_revenuecat_app_user_id: revenueCatAppUserId,
        referee_code: refereeCode,
        status: "pending",
        redeemed_at: sqlHoursAgo(24),
      });
      return;
    }

    if (sql.includes("UPDATE referral_redemptions SET status = 'confirmed'")) {
      const [actorId, revenueCatAppUserId, confirmedRevenueCatAppUserId, id] = params;
      this.redemptions = this.redemptions.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              status: "confirmed",
              referee_actor_id: entry.referee_actor_id || actorId,
              referee_revenuecat_app_user_id: entry.referee_revenuecat_app_user_id || revenueCatAppUserId,
              confirmed_revenuecat_app_user_id: confirmedRevenueCatAppUserId,
            }
          : entry
      );
      return;
    }

    if (sql.includes("INSERT OR IGNORE INTO referral_rewards")) {
      const [redemptionId, actorId, revenueCatAppUserId] = params;
      const beneficiaryRole = sql.includes("'referrer'") ? "referrer" : "referee";
      if (!this.rewards.some((entry) => entry.redemption_id === redemptionId && entry.beneficiary_role === beneficiaryRole)) {
        this.rewards.push({
          id: this.nextId++,
          redemption_id: redemptionId,
          beneficiary_role: beneficiaryRole,
          beneficiary_actor_id: actorId,
          beneficiary_revenuecat_app_user_id: revenueCatAppUserId,
          status: "earned",
        });
      }
      return 1;
    }

    if (sql.includes("UPDATE referral_rewards SET status = ? WHERE id = ? AND status = ?")) {
      const [nextStatus, id, currentStatus] = params;
      const reward = this.rewards.find((entry) => entry.id === id && entry.status === currentStatus);
      if (!reward) return 0;
      reward.status = nextStatus;
      return 1;
    }

    if (sql.includes("UPDATE referral_rewards SET status = 'granting'")) {
      const [id] = params;
      const reward = this.rewards.find((entry) => entry.id === id && entry.status === "earned");
      if (!reward) return 0;
      reward.status = "granting";
      return 1;
    }

    if (sql.includes("UPDATE referral_rewards SET status = 'granted'")) {
      const [id] = params;
      const reward = this.rewards.find((entry) => entry.id === id && entry.status === "granting");
      if (!reward) return 0;
      reward.status = "granted";
      return 1;
    }

    if (sql.includes("UPDATE referral_rewards SET status = 'earned'")) {
      const [id] = params;
      const reward = this.rewards.find((entry) => entry.id === id && entry.status === "granting");
      if (!reward) return 0;
      reward.status = "earned";
      return 1;
    }

    if (sql.includes("UPDATE referral_offer_codes")) {
      if (sql.includes("SET status = 'issued'")) {
        const [actorId, revenueCatAppUserId, redemptionId, id] = params;
        const offerCode = this.offerCodes.find((entry) => entry.id === id && entry.status === "available");
        if (!offerCode) return 0;
        Object.assign(offerCode, {
          status: "issued",
          issued_to_actor_id: actorId,
          issued_to_rc_app_user_id: revenueCatAppUserId,
          redemption_id: redemptionId,
          issued_at: new Date().toISOString(),
        });
        return 1;
      }
      if (sql.includes("SET status = 'void'")) {
        const [id] = params;
        const offerCode = this.offerCodes.find((entry) => entry.id === id && entry.status === "issued");
        if (!offerCode) return 0;
        offerCode.status = "void";
        return 1;
      }
    }

    if (sql.includes("UPDATE referral_redemptions SET status = 'expired'")) {
      const [id] = params;
      this.redemptions = this.redemptions.map((entry) =>
        entry.id === id ? { ...entry, status: "expired" } : entry
      );
    }
  }
}

function matchesIdentity(row, prefix, sql, params) {
  let index = 0;
  const checks = [];
  if (sql.includes(`${prefix}_device_id = ?`)) checks.push(row[`${prefix}_device_id`] === params[index++]);
  if (sql.includes(`${prefix}_actor_id = ?`)) checks.push(row[`${prefix}_actor_id`] === params[index++]);
  if (sql.includes(`${prefix}_revenuecat_app_user_id = ?`)) {
    checks.push(row[`${prefix}_revenuecat_app_user_id`] === params[index++]);
  }
  return checks.some(Boolean);
}

function makeRateLimiterBinding() {
  const counts = new Map();
  return {
    binding: {
      idFromName(name) {
        return name;
      },
      get(id) {
        return {
          async fetch(input) {
            const request = input instanceof Request ? input : new Request(String(input));
            const url = new URL(request.url);
            const periodKey = url.searchParams.get("periodKey") || "";
            const key = `${id}:${periodKey}`;
            if (url.searchParams.get("commit") === "true") {
              counts.set(key, (counts.get(key) || 0) + 1);
            }
            return new Response(JSON.stringify({ count: counts.get(key) || 0 }), {
              headers: { "Content-Type": "application/json" },
            });
          },
        };
      },
    },
  };
}

function referralEnv(db, overrides = {}) {
  return {
    DB: db,
    NODE_ENV: "test",
    REVENUECAT_SECRET_KEY: "rc-secret",
    REVENUECAT_ENTITLEMENT_ID: "Catalyst Cash Pro",
    ...overrides,
  };
}

async function routeGet(db, path, envOverrides = {}) {
  const request = new Request(`https://api.test${path}`);
  const response = await handleReferralRoute(
    request,
    referralEnv(db, envOverrides),
    new URL(request.url).pathname,
    "*"
  );
  return {
    status: response.status,
    body: await response.json(),
  };
}

async function route(db, path, body, headers = {}, envOverrides = {}) {
  const request = new Request(`https://api.test${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const response = await handleReferralRoute(
    request,
    referralEnv(db, envOverrides),
    path,
    "*"
  );
  return {
    status: response.status,
    body: await response.json(),
  };
}

function addOfferCode(db, { code, plan = "monthly", status = "available", actorId = null, revenueCatAppUserId = null, redemptionId = null } = {}) {
  const row = {
    id: db.nextId++,
    code,
    plan,
    status,
    issued_to_actor_id: actorId,
    issued_to_rc_app_user_id: revenueCatAppUserId,
    redemption_id: redemptionId,
    issued_at: status === "available" ? null : new Date().toISOString(),
    redeemed_at: null,
  };
  db.offerCodes.push(row);
  return row;
}

function activePaidProResponse() {
  return new Response(JSON.stringify({
    subscriber: {
      entitlements: {
        "Catalyst Cash Pro": {
          expires_date: "2099-01-01T00:00:00Z",
          purchase_date: isoHoursAgo(23),
          product_identifier: "com.catalystcash.pro.monthly.v2",
        },
      },
      subscriptions: {
        "com.catalystcash.pro.monthly.v2": { store: "app_store" },
      },
    },
  }));
}

// Seed pre-existing referrer reward rows for a fixed identity, so accrual-cap tests
// can start with a referrer already at (or near) the ceiling.
function seedReferrerRewards(db, count, { actorId, revenueCatAppUserId, status = "earned" }) {
  for (let index = 0; index < count; index += 1) {
    const seq = 9000 + db.rewards.length;
    db.rewards.push({
      id: seq,
      redemption_id: seq,
      beneficiary_role: "referrer",
      beneficiary_actor_id: actorId,
      beneficiary_revenuecat_app_user_id: revenueCatAppUserId,
      status,
    });
  }
}

// Register a referrer code, redeem it as a distinct referee, and confirm the referral
// against an active paid Pro entitlement — driving the full path into queueReferralRewards.
async function confirmNewReferral(db, {
  code = "CC-ABC123",
  referrerDeviceId = "owner-a",
  referrerActorId = "actor-referrer",
  referrerRcId = "cc_referrer",
  refereeDeviceId = "device-referee",
  refereeActorId = "actor-referee",
  refereeRcId = "cc_referee",
  refereeCode = "CC-111111",
} = {}) {
  await route(db, "/referral/register", {
    code,
    deviceId: referrerDeviceId,
    actorId: referrerActorId,
    revenueCatAppUserId: referrerRcId,
  });
  await route(db, "/referral/redeem", {
    code,
    deviceId: refereeDeviceId,
    actorId: refereeActorId,
    revenueCatAppUserId: refereeRcId,
    refereeCode,
  });
  vi.stubGlobal("fetch", vi.fn(async () => activePaidProResponse()));
  return route(db, "/referral/confirm", {
    deviceId: refereeDeviceId,
    actorId: refereeActorId,
    revenueCatAppUserId: refereeRcId,
  });
}

function referrerRewardCount(db, actorId = "actor-referrer") {
  return db.rewards.filter(
    (entry) => entry.beneficiary_role === "referrer" && entry.beneficiary_actor_id === actorId
  ).length;
}

describe("referral routes", () => {
  it("rejects unauthenticated production requests", async () => {
    const response = await handleReferralRoute(
      new Request("https://api.test/referral/stats?deviceId=spoofed"),
      { DB: new ReferralD1() },
      "/referral/stats",
      "*"
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: "Invalid or missing identity session" });
  });

  it("uses the legacy device identity only when the referral gate is disabled", async () => {
    const response = await handleReferralRoute(
      new Request("https://api.test/referral/stats?deviceId=outage-device"),
      {
        DB: new ReferralD1(),
        NODE_ENV: "production",
        REQUIRE_REFERRAL_IDENTITY: "false",
      },
      "/referral/stats",
      "*"
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true, code: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("allows referral registration under the configured rate limit", async () => {
    const db = new ReferralD1();
    const limiter = makeRateLimiterBinding();
    const env = {
      RATE_LIMITER: limiter.binding,
      REFERRAL_REGISTER_IDENTITY_LIMIT: "2",
      REFERRAL_REGISTER_IP_LIMIT: "20",
    };
    const headers = { "CF-Connecting-IP": "203.0.113.10" };

    const first = await route(db, "/referral/register", {
      code: "CC-ABC123",
      deviceId: "owner-a",
    }, headers, env);
    const second = await route(db, "/referral/register", {
      code: "CC-DEF456",
      deviceId: "owner-a",
    }, headers, env);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(db.referrals.map((entry) => entry.code)).toEqual(["CC-ABC123", "CC-DEF456"]);
  });

  it("rate limits referral registration by identity", async () => {
    const db = new ReferralD1();
    const limiter = makeRateLimiterBinding();
    const env = {
      RATE_LIMITER: limiter.binding,
      REFERRAL_REGISTER_IDENTITY_LIMIT: "2",
      REFERRAL_REGISTER_IP_LIMIT: "20",
    };
    const headers = { "CF-Connecting-IP": "203.0.113.10" };

    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" }, headers, env);
    await route(db, "/referral/register", { code: "CC-DEF456", deviceId: "owner-a" }, headers, env);
    const blocked = await route(db, "/referral/register", { code: "CC-GHI789", deviceId: "owner-a" }, headers, env);

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "rate_limited" });
    expect(db.referrals.map((entry) => entry.code)).toEqual(["CC-ABC123", "CC-DEF456"]);
  });

  it("rate limits referral redemption by IP when callers rotate identities", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" });

    const limiter = makeRateLimiterBinding();
    const env = {
      RATE_LIMITER: limiter.binding,
      REFERRAL_REDEEM_IDENTITY_LIMIT: "20",
      REFERRAL_REDEEM_IP_LIMIT: "2",
    };
    const headers = { "CF-Connecting-IP": "203.0.113.20" };

    expect((await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-a",
      refereeCode: "CC-111111",
    }, headers, env)).status).toBe(200);
    expect((await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-b",
      refereeCode: "CC-222222",
    }, headers, env)).status).toBe(200);
    const blocked = await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-c",
      refereeCode: "CC-333333",
    }, headers, env);

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "rate_limited" });
    expect(db.redemptions.map((entry) => entry.referee_device_id)).toEqual(["device-a", "device-b"]);
  });

  it("blocks self-referral across reinstall when the Catalyst actor matches", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", {
      code: "CC-ABC123",
      deviceId: "device-original",
      actorId: "actor-owner",
      revenueCatAppUserId: "cc_actor-owner",
    });

    const result = await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-after-reinstall",
      actorId: "actor-owner",
      revenueCatAppUserId: "cc_actor-owner-new",
      refereeCode: "CC-ZZZ999",
    });

    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/own referral/);
  });

  it("allows only one redeemed referral per RevenueCat customer across installs", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" });
    await route(db, "/referral/register", { code: "CC-DEF456", deviceId: "owner-b" });

    await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-first",
      revenueCatAppUserId: "cc_referee",
      refereeCode: "CC-111111",
    });
    const second = await route(db, "/referral/redeem", {
      code: "CC-DEF456",
      deviceId: "device-second-install",
      revenueCatAppUserId: "cc_referee",
      refereeCode: "CC-222222",
    });

    expect(second.status).toBe(200);
    expect(second.body.alreadyRedeemed).toBe(true);
    expect(second.body.status).toBe("pending");
    expect(db.redemptions).toHaveLength(1);
  });

  it("confirms a referral only after RevenueCat verifies an active paid Pro entitlement", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" });
    await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-first",
      revenueCatAppUserId: "cc_referee",
      refereeCode: "CC-111111",
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: isoHoursAgo(23),
            product_identifier: "com.catalystcash.pro.monthly.v2",
          },
        },
        subscriptions: {
          "com.catalystcash.pro.monthly.v2": { store: "app_store" },
        },
      },
    })));
    vi.stubGlobal("fetch", fetchMock);

    const confirmed = await route(db, "/referral/confirm", {
      deviceId: "device-second-install",
      revenueCatAppUserId: "cc_referee",
    });

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("confirmed");
    expect(db.redemptions[0]).toMatchObject({
      status: "confirmed",
      confirmed_revenuecat_app_user_id: "cc_referee",
    });
    expect(db.rewards).toEqual([
      expect.objectContaining({ beneficiary_role: "referrer", status: "earned" }),
      expect.objectContaining({
        beneficiary_role: "referee",
        beneficiary_revenuecat_app_user_id: "cc_referee",
        status: "earned",
      }),
    ]);
    expect(confirmed.body.rewardStatus).toBe("earned");
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/promotional"),
      expect.anything()
    );
  });

  it("does not confirm a referral with only a device id as the RevenueCat subscriber", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" });
    await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-first",
      refereeCode: "CC-111111",
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: isoHoursAgo(23),
            product_identifier: "com.catalystcash.pro.monthly.v2",
          },
        },
      },
    })));
    vi.stubGlobal("fetch", fetchMock);

    const confirmed = await route(db, "/referral/confirm", {
      deviceId: "device-first",
    });

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("pending");
    expect(db.redemptions[0].status).toBe("pending");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not confirm from a Pro subscription purchased before the referral was redeemed", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" });
    await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-first",
      revenueCatAppUserId: "cc_existing_pro",
      refereeCode: "CC-111111",
    });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: isoHoursAgo(48),
            product_identifier: "com.catalystcash.pro.monthly.v2",
          },
        },
      },
    }))));

    const confirmed = await route(db, "/referral/confirm", {
      deviceId: "device-first",
      revenueCatAppUserId: "cc_existing_pro",
    });

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("pending");
    expect(db.redemptions[0].status).toBe("pending");
  });

  it("does not treat a RevenueCat promotional entitlement as a paid conversion", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" });
    await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-first",
      revenueCatAppUserId: "cc_promo_referee",
      refereeCode: "CC-111111",
    });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: isoHoursAgo(23),
            product_identifier: "rc_promo_Catalyst_Cash_Pro_monthly",
          },
        },
        subscriptions: {
          "rc_promo_Catalyst_Cash_Pro_monthly": { store: "promotional" },
        },
      },
    }))));

    const result = await route(db, "/referral/confirm", {
      deviceId: "device-first",
      revenueCatAppUserId: "cc_promo_referee",
    });

    expect(result.body.status).toBe("pending");
    expect(db.redemptions[0].status).toBe("pending");
    expect(db.rewards).toHaveLength(0);
  });

  it("keeps stats read-only without issuing an available offer code", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 45,
      redemption_id: 7,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });
    addOfferCode(db, { code: "MONTHLY-READONLY", plan: "monthly" });

    const result = await routeGet(
      db,
      "/referral/stats?deviceId=device-referrer&actorId=actor-referrer&revenueCatAppUserId=cc_referrer"
    );

    expect(result.status).toBe(200);
    expect(result.body.rewardStatus).toBe("earned");
    expect(result.body.bankedRewardMonths).toBe(1);
    expect(result.body.offerCode).toBeNull();
    expect(db.rewards[0].status).toBe("earned");
    expect(db.offerCodes[0].status).toBe("available");
  });

  it("issues an offer code to a never-paid referrer before the promotional fallback gate", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 50,
      redemption_id: 8,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });
    addOfferCode(db, { code: "MONTHLY-CODE-1", plan: "monthly" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
      plan: "monthly",
    });

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      rewardStatus: "code_issued",
      plan: "monthly",
      offerCode: "MONTHLY-CODE-1",
    });
    expect(result.body.redeemUrl).toContain("code=MONTHLY-CODE-1");
    expect(db.rewards[0].status).toBe("code_issued");
    expect(db.offerCodes[0]).toMatchObject({
      status: "issued",
      issued_to_actor_id: "actor-referrer",
      issued_to_rc_app_user_id: "cc_referrer",
      redemption_id: 8,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not double-issue offer codes under concurrent reward claims", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 52,
      redemption_id: 8,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });
    addOfferCode(db, { code: "MONTHLY-RACE-1", plan: "monthly" });
    addOfferCode(db, { code: "MONTHLY-RACE-2", plan: "monthly" });

    const [first, second] = await Promise.all([
      route(db, "/referral/reward/claim", {
        deviceId: "device-referrer",
        actorId: "actor-referrer",
        revenueCatAppUserId: "cc_referrer",
        plan: "monthly",
      }),
      route(db, "/referral/reward/claim", {
        deviceId: "device-referrer",
        actorId: "actor-referrer",
        revenueCatAppUserId: "cc_referrer",
        plan: "monthly",
      }),
    ]);

    expect([first.status, second.status]).toEqual([200, 200]);
    const issuedCodes = db.offerCodes.filter((entry) => entry.status === "issued");
    expect(issuedCodes).toHaveLength(1);
    expect(db.rewards[0].status).toBe("code_issued");

    const responseCodes = [first.body.offerCode, second.body.offerCode].filter(Boolean);
    expect(new Set(responseCodes)).toEqual(new Set(["MONTHLY-RACE-1"]));
  });

  it("returns the same already-issued offer code on re-poll", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 53,
      redemption_id: 8,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });
    addOfferCode(db, { code: "MONTHLY-SAME-1", plan: "monthly" });
    addOfferCode(db, { code: "MONTHLY-SAME-2", plan: "monthly" });

    const first = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
      plan: "monthly",
    });
    const second = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
      plan: "monthly",
    });

    expect(first.body.offerCode).toBe("MONTHLY-SAME-1");
    expect(second.body.offerCode).toBe("MONTHLY-SAME-1");
    expect(db.offerCodes.filter((entry) => entry.status === "issued")).toHaveLength(1);
    expect(db.offerCodes.find((entry) => entry.code === "MONTHLY-SAME-2")?.status).toBe("available");
  });

  it("returns unavailable for an explicitly selected empty plan but keeps implicit promo fallback", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 54,
      redemption_id: 8,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      subscriber: { entitlements: {}, subscriptions: {} },
    })));
    vi.stubGlobal("fetch", fetchMock);

    const unavailable = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
      plan: "annual",
    });

    expect(unavailable.body).toMatchObject({
      rewardStatus: "unavailable",
      plan: "annual",
      offerCode: null,
    });
    expect(db.rewards[0].status).toBe("earned");
    expect(fetchMock).not.toHaveBeenCalled();

    const fallback = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });

    expect(fallback.body.rewardStatus).toBe("awaiting_conversion");
    expect(db.rewards[0].status).toBe("earned");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("allocates monthly and annual offer codes from their matching pools", async () => {
    const db = new ReferralD1();
    db.rewards.push(
      {
        id: 55,
        redemption_id: 8,
        beneficiary_role: "referrer",
        beneficiary_actor_id: "actor-monthly",
        beneficiary_revenuecat_app_user_id: "cc_monthly",
        status: "earned",
      },
      {
        id: 56,
        redemption_id: 9,
        beneficiary_role: "referrer",
        beneficiary_actor_id: "actor-annual",
        beneficiary_revenuecat_app_user_id: "cc_annual",
        status: "earned",
      }
    );
    addOfferCode(db, { code: "MONTHLY-POOL", plan: "monthly" });
    addOfferCode(db, { code: "ANNUAL-POOL", plan: "annual" });

    const monthly = await route(db, "/referral/reward/claim", {
      deviceId: "device-monthly",
      actorId: "actor-monthly",
      revenueCatAppUserId: "cc_monthly",
      plan: "monthly",
    });
    const annual = await route(db, "/referral/reward/claim", {
      deviceId: "device-annual",
      actorId: "actor-annual",
      revenueCatAppUserId: "cc_annual",
      plan: "annual",
    });

    expect(monthly.body).toMatchObject({ rewardStatus: "code_issued", plan: "monthly", offerCode: "MONTHLY-POOL" });
    expect(annual.body).toMatchObject({ rewardStatus: "code_issued", plan: "annual", offerCode: "ANNUAL-POOL" });
  });

  it("lets both referrer and referee claim offer codes after confirmation", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", {
      code: "CC-ABC123",
      deviceId: "owner-a",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });
    await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-referee",
      actorId: "actor-referee",
      revenueCatAppUserId: "cc_referee",
      refereeCode: "CC-111111",
    });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: isoHoursAgo(23),
            product_identifier: "com.catalystcash.pro.monthly.v2",
          },
        },
        subscriptions: {
          "com.catalystcash.pro.monthly.v2": { store: "app_store" },
        },
      },
    }))));

    const confirmed = await route(db, "/referral/confirm", {
      deviceId: "device-referee",
      actorId: "actor-referee",
      revenueCatAppUserId: "cc_referee",
    });
    addOfferCode(db, { code: "MONTHLY-REFERRER", plan: "monthly" });
    addOfferCode(db, { code: "MONTHLY-REFEREE", plan: "monthly" });

    const referrerClaim = await route(db, "/referral/reward/claim", {
      deviceId: "owner-a",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
      plan: "monthly",
    });
    const refereeClaim = await route(db, "/referral/reward/claim", {
      deviceId: "device-referee",
      actorId: "actor-referee",
      revenueCatAppUserId: "cc_referee",
      plan: "monthly",
    });

    expect(confirmed.body.rewardStatus).toBe("earned");
    expect(referrerClaim.body.offerCode).toBe("MONTHLY-REFERRER");
    expect(refereeClaim.body.offerCode).toBe("MONTHLY-REFEREE");
    expect(db.rewards).toEqual(expect.arrayContaining([
      expect.objectContaining({ beneficiary_role: "referrer", status: "code_issued" }),
      expect.objectContaining({ beneficiary_role: "referee", status: "code_issued" }),
    ]));
  });

  it("keeps a referrer's reward earned until they have real purchase history", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 51,
      redemption_id: 8,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      subscriber: { entitlements: {}, subscriptions: {} },
    })));
    vi.stubGlobal("fetch", fetchMock);

    const result = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });

    expect(result.status).toBe(200);
    expect(result.body.rewardStatus).toBe("awaiting_conversion");
    expect(db.rewards[0].status).toBe("earned");
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/promotional"),
      expect.anything()
    );
  });

  it("grants a referrer's banked month at lapse after they make a real purchase", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 61,
      redemption_id: 9,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });

    let subscriberPayload = { subscriber: { entitlements: {}, subscriptions: {} } };
    const fetchMock = vi.fn(async (_url, init = {}) => {
      if (init.method === "POST") return new Response(JSON.stringify({ subscriber: {} }));
      return new Response(JSON.stringify(subscriberPayload));
    });
    vi.stubGlobal("fetch", fetchMock);

    const awaiting = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });
    expect(awaiting.body.rewardStatus).toBe("awaiting_conversion");
    expect(db.rewards[0].status).toBe("earned");

    subscriberPayload = {
      subscriber: {
        entitlements: {},
        subscriptions: {
          "com.catalystcash.pro.monthly.v2": {
            store: "app_store",
            purchase_date: isoHoursAgo(48),
            expires_date: isoHoursAgo(1),
          },
        },
      },
    };

    const granted = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });

    expect(granted.status).toBe(200);
    expect(granted.body.rewardStatus).toBe("granted");
    expect(db.rewards[0].status).toBe("granted");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/entitlements/Catalyst%20Cash%20Pro/promotional"),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ duration: "monthly" }),
      })
    );
  });

  it("keeps an active-paid beneficiary's reward banked", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 71,
      redemption_id: 10,
      beneficiary_role: "referrer",
      beneficiary_actor_id: "actor-referrer",
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "earned",
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: isoHoursAgo(2),
            product_identifier: "com.catalystcash.pro.monthly.v2",
          },
        },
        subscriptions: {
          "com.catalystcash.pro.monthly.v2": { store: "app_store" },
        },
      },
    })));
    vi.stubGlobal("fetch", fetchMock);

    const result = await route(db, "/referral/reward/claim", {
      deviceId: "device-referrer",
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });

    expect(result.status).toBe(200);
    expect(result.body.rewardStatus).toBe("banked");
    expect(db.rewards[0].status).toBe("earned");
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/promotional"),
      expect.anything()
    );
  });

  it("grants a banked month exactly once when paid Pro is no longer active", async () => {
    const db = new ReferralD1();
    db.rewards.push({
      id: 41,
      redemption_id: 7,
      beneficiary_role: "referee",
      beneficiary_actor_id: "actor-referee",
      beneficiary_revenuecat_app_user_id: "cc_referee",
      status: "earned",
    });

    const fetchMock = vi.fn(async (_url, init = {}) => {
      if (init.method === "POST") return new Response(JSON.stringify({ subscriber: {} }));
      return new Response(JSON.stringify({
        subscriber: {
          entitlements: {},
          subscriptions: {
            "com.catalystcash.pro.monthly.v2": {
              store: "app_store",
              purchase_date: isoHoursAgo(48),
              expires_date: isoHoursAgo(1),
            },
          },
        },
      }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await route(db, "/referral/reward/claim", {
      deviceId: "device-referee",
      actorId: "actor-referee",
      revenueCatAppUserId: "cc_referee",
    });

    expect(result.status).toBe(200);
    expect(result.body.rewardStatus).toBe("granted");
    expect(db.rewards[0].status).toBe("granted");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/entitlements/Catalyst%20Cash%20Pro/promotional"),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ duration: "monthly" }),
      })
    );
  });

  it("reports bonus months from actual banked and granted reward rows", async () => {
    const db = new ReferralD1();
    db.referrals.push({
      code: "CC-ABC123",
      owner_device_id: "owner-a",
      owner_actor_id: "actor-owner",
      owner_revenuecat_app_user_id: "cc_owner",
    });
    for (let index = 0; index < 15; index += 1) {
      db.redemptions.push({
        id: index + 1,
        code: "CC-ABC123",
        referee_device_id: `device-${index}`,
        status: "confirmed",
      });
    }
    db.rewards.push(
      {
        id: 101,
        redemption_id: 1,
        beneficiary_role: "referrer",
        beneficiary_actor_id: "actor-owner",
        beneficiary_revenuecat_app_user_id: "cc_owner",
        status: "earned",
      },
      {
        id: 102,
        redemption_id: 2,
        beneficiary_role: "referrer",
        beneficiary_actor_id: "actor-owner",
        beneficiary_revenuecat_app_user_id: "cc_owner",
        status: "earned",
      },
      {
        id: 103,
        redemption_id: 3,
        beneficiary_role: "referrer",
        beneficiary_actor_id: "actor-owner",
        beneficiary_revenuecat_app_user_id: "cc_owner",
        status: "granted",
      },
      {
        id: 104,
        redemption_id: 4,
        beneficiary_role: "referrer",
        beneficiary_actor_id: "actor-owner",
        beneficiary_revenuecat_app_user_id: "cc_owner",
        status: "code_issued",
      }
    );
    addOfferCode(db, {
      code: "MONTHLY-ISSUED",
      plan: "monthly",
      status: "issued",
      actorId: "actor-owner",
      revenueCatAppUserId: "cc_owner",
      redemptionId: 4,
    });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      subscriber: { entitlements: {}, subscriptions: {} },
    }))));

    const result = await routeGet(
      db,
      "/referral/stats?deviceId=owner-a&actorId=actor-owner&revenueCatAppUserId=cc_owner"
    );

    expect(result.status).toBe(200);
    expect(result.body.totalReferred).toBe(15);
    expect(result.body.bankedRewardMonths).toBe(2);
    expect(result.body.issuedRewardMonths).toBe(1);
    expect(result.body.grantedRewardMonths).toBe(1);
    expect(result.body.bonusMonthsEarned).toBe(4);
    expect(result.body.offerCodeStatus).toBe("issued");
    expect(result.body.offerCode).toBe("MONTHLY-ISSUED");
  });

  it("expires pending referrals that do not convert within 30 days", async () => {
    const db = new ReferralD1();
    await route(db, "/referral/register", { code: "CC-ABC123", deviceId: "owner-a" });
    await route(db, "/referral/redeem", {
      code: "CC-ABC123",
      deviceId: "device-first",
      revenueCatAppUserId: "cc_slow_referee",
      refereeCode: "CC-111111",
    });
    db.redemptions[0].redeemed_at = "2026-01-01 04:00:00";

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: "2026-04-26T04:01:00Z",
            product_identifier: "com.catalystcash.pro.monthly.v2",
          },
        },
      },
    }))));

    const confirmed = await route(db, "/referral/confirm", {
      deviceId: "device-first",
      revenueCatAppUserId: "cc_slow_referee",
    });

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("expired");
    expect(db.redemptions[0].status).toBe("expired");
  });

  it("still mints a referrer reward one below the per-account cap", async () => {
    const db = new ReferralD1();
    seedReferrerRewards(db, MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT - 1, {
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });

    const confirmed = await confirmNewReferral(db);

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("confirmed");
    expect(referrerRewardCount(db)).toBe(MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT);
  });

  it("mints no referrer reward at the cap but still rewards the referee", async () => {
    const db = new ReferralD1();
    seedReferrerRewards(db, MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT, {
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
    });

    const confirmed = await confirmNewReferral(db);

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("confirmed");
    // Referrer stays pinned at the ceiling; the referee's own reward is unaffected.
    expect(referrerRewardCount(db)).toBe(MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT);
    const refereeRewards = db.rewards.filter(
      (entry) => entry.beneficiary_role === "referee" && entry.beneficiary_actor_id === "actor-referee"
    );
    expect(refereeRewards).toHaveLength(1);
  });

  it("counts the referrer cap across mixed non-void reward statuses", async () => {
    const db = new ReferralD1();
    const identity = { actorId: "actor-referrer", revenueCatAppUserId: "cc_referrer" };
    // granted + code_issued + earned all count toward the ceiling.
    seedReferrerRewards(db, 1, { ...identity, status: "granted" });
    seedReferrerRewards(db, 1, { ...identity, status: "code_issued" });
    seedReferrerRewards(db, MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT - 2, { ...identity, status: "earned" });

    const confirmed = await confirmNewReferral(db);

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("confirmed");
    // No new referrer reward: the mixed-status rows already sum to the cap.
    expect(referrerRewardCount(db)).toBe(MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT);
  });

  it("increments totalReferred on a capped confirm without minting a bonus month", async () => {
    const db = new ReferralD1();
    seedReferrerRewards(db, MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT, {
      actorId: "actor-referrer",
      revenueCatAppUserId: "cc_referrer",
      status: "earned",
    });

    const statsQuery = "/referral/stats?deviceId=owner-a&actorId=actor-referrer&revenueCatAppUserId=cc_referrer";
    const before = await routeGet(db, statsQuery);
    expect(before.body.totalReferred).toBe(0);
    expect(before.body.bonusMonthsEarned).toBe(MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT);

    const confirmed = await confirmNewReferral(db);
    expect(confirmed.body.status).toBe("confirmed");

    const after = await routeGet(db, statsQuery);
    expect(after.body.totalReferred).toBe(1);
    expect(after.body.bonusMonthsEarned).toBe(MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT);
  });
});
