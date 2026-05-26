import { afterEach, describe, expect, it, vi } from "vitest";
import { handleReferralRoute } from "./referralRoutes.js";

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
            db.write(sql, params);
            return { success: true };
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
      if (sql.includes("SELECT owner_device_id")) return [{ owner_device_id: row.owner_device_id }];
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

async function route(db, path, body, headers = {}) {
  const request = new Request(`https://api.test${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const response = await handleReferralRoute(
    request,
    { DB: db, REVENUECAT_SECRET_KEY: "rc-secret", REVENUECAT_ENTITLEMENT_ID: "Catalyst Cash Pro" },
    path,
    "*"
  );
  return {
    status: response.status,
    body: await response.json(),
  };
}

describe("referral routes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      subscriber: {
        entitlements: {
          "Catalyst Cash Pro": {
            expires_date: "2099-01-01T00:00:00Z",
            purchase_date: isoHoursAgo(23),
            product_identifier: "com.catalystcash.pro.monthly.v2",
          },
        },
      },
    }))));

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
});
