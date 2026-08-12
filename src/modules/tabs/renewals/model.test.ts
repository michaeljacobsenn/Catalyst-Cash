import { describe, expect, it } from "vitest";

import {
  buildGroupedRenewalItems,
  buildRenewalGroups,
  buildRenewalStackGroups,
  calculateMonthlyRenewalTotal,
  countActiveRenewalItems,
  countInactiveRenewalItems,
  createEmptyRenewalFormState,
  isInactiveRenewal,
  assignRenewalToCustomStack,
  assignRenewalToStack,
  ungroupRenewalFromStack,
} from "./model";

const categoryMeta = {
  housing: { label: "Housing & Utilities", color: "#f00" },
  subs: { label: "Subscriptions", color: "#00f" },
  insurance: { label: "Insurance", color: "#fa0" },
  transport: { label: "Transportation", color: "#0af" },
  essentials: { label: "Groceries & Essentials", color: "#0f0" },
  medical: { label: "Medical & Health", color: "#0aa" },
  sinking: { label: "Sinking Funds", color: "#a0f" },
  onetime: { label: "One-Time Expenses", color: "#ff0" },
  inactive: { label: "Inactive & History", color: "#999" },
  fixed: { label: "Housing & Utilities", color: "#f00" },
  monthly: { label: "Housing & Utilities", color: "#f00" },
  cadence: { label: "Subscriptions", color: "#00f" },
  periodic: { label: "Subscriptions", color: "#00f" },
  af: { label: "Annual Fees", color: "#b86" },
};

describe("renewals model", () => {
  it("creates a reusable empty renewal draft state", () => {
    expect(createEmptyRenewalFormState()).toEqual({
      name: "",
      amount: "",
      interval: 1,
      intervalUnit: "months",
      source: "",
      chargedTo: "",
      chargedToId: "",
      chargedToType: "",
      category: "",
      nextDue: "",
      startedAt: "",
      introPrice: "",
      introEndsAt: "",
      introCycles: "",
      freeTrial: false,
    });
  });

  it("merges annual fees without duplicating linked renewals and marks expired items", () => {
    const items = buildGroupedRenewalItems(
      [
        {
          name: "Chase Sapphire Annual Fee",
          linkedCardId: "card_1",
          amount: 95,
          interval: 1,
          intervalUnit: "years",
          category: "subs",
        },
        {
          name: "Concert Ticket",
          amount: 120,
          interval: 1,
          intervalUnit: "one-time",
          nextDue: "2026-03-01",
          category: "onetime",
        },
      ] as never[],
      [
        {
          name: "Chase Sapphire Annual Fee",
          cardName: "Chase Sapphire",
          linkedCardId: "card_1",
          amount: 95,
          interval: 1,
          intervalUnit: "years",
        },
        {
          name: "Amex Gold Annual Fee",
          cardName: "Amex Gold",
          linkedCardId: "card_2",
          amount: 325,
          interval: 1,
          intervalUnit: "years",
        },
      ] as never[],
      "2026-04-16"
    );

    expect(items).toHaveLength(3);
    expect(items.filter((item) => item.linkedCardId === "card_1")).toHaveLength(1);
    expect(items.find((item) => item.name === "Concert Ticket")?.isExpired).toBe(true);
    expect(items.find((item) => item.linkedCardId === "card_2")?.originalIndex).toBeUndefined();
  });

  it("projects recurring past due dates forward before active date sorting", () => {
    const items = buildGroupedRenewalItems(
      [
        {
          name: "Dad / EZPass",
          amount: 52.5,
          interval: 1,
          intervalUnit: "weeks",
          nextDue: "2026-04-21",
          category: "transport",
        },
        {
          name: "Google AI Pro",
          amount: 20,
          interval: 1,
          intervalUnit: "months",
          nextDue: "2026-04-22",
          category: "subs",
        },
        {
          name: "Gym",
          amount: 29.26,
          interval: 1,
          intervalUnit: "months",
          nextDue: "2026-04-27",
          category: "medical",
        },
        {
          name: "Expired One Time",
          amount: 45,
          interval: 1,
          intervalUnit: "one-time",
          nextDue: "2026-04-22",
          category: "onetime",
        },
      ] as never[],
      [],
      "2026-04-25"
    );

    expect(items.find((item) => item.name === "Dad / EZPass")?.nextDue).toBe("2026-04-28");
    expect(items.find((item) => item.name === "Google AI Pro")?.nextDue).toBe("2026-05-22");
    expect(items.find((item) => item.name === "Gym")?.nextDue).toBe("2026-04-27");
    expect(items.find((item) => item.name === "Expired One Time")?.isExpired).toBe(true);

    const groups = buildRenewalGroups(items, {
      sortBy: "date",
      showInactive: false,
      categoryMeta,
    });

    expect(groups[0]?.items.map((item) => item.name)).toEqual(["Gym", "Dad / EZPass", "Google AI Pro"]);
  });

  it("keeps duplicate subscriptions when names match but due dates or identities differ", () => {
    const items = buildGroupedRenewalItems(
      [
        {
          id: "icloud-personal",
          name: "iCloud+",
          amount: 2.99,
          interval: 1,
          intervalUnit: "months",
          nextDue: "2026-04-22",
          chargedToId: "delta-card",
          category: "subs",
        },
        {
          id: "icloud-family",
          name: "iCloud+",
          amount: 2.99,
          interval: 1,
          intervalUnit: "months",
          nextDue: "2026-04-28",
          chargedToId: "checking",
          category: "subs",
        },
        {
          id: "icloud-work",
          name: "iCloud+",
          amount: 2.99,
          interval: 1,
          intervalUnit: "months",
          nextDue: "2026-04-28",
          chargedToId: "business-card",
          category: "subs",
        },
      ] as never[],
      [],
      "2026-04-25"
    );

    expect(items).toHaveLength(3);
    expect(items.map((item) => item.originalIndex)).toEqual([0, 1, 2]);

    const groups = buildRenewalGroups(items, {
      sortBy: "date",
      showInactive: false,
      categoryMeta,
    });

    expect(groups[0]?.items.map((item) => `${item.id}:${item.nextDue}`)).toEqual([
      "icloud-family:2026-04-28",
      "icloud-work:2026-04-28",
      "icloud-personal:2026-05-22",
    ]);
  });

  it("does not suppress a real renewal just because a generated annual fee shares its name", () => {
    const items = buildGroupedRenewalItems(
      [
        {
          id: "manual-fee",
          name: "Amex Gold Annual Fee",
          amount: 325,
          interval: 1,
          intervalUnit: "years",
          nextDue: "2026-05-01",
          category: "subs",
        },
      ] as never[],
      [
        {
          id: "card_2",
          linkedCardId: "card_2",
          cardName: "Amex Gold",
          name: "Amex Gold Annual Fee",
          amount: 325,
          interval: 1,
          intervalUnit: "years",
          nextDue: "2026-06-01",
          isCardAF: true,
        },
      ] as never[],
      "2026-04-25"
    );

    expect(items.map((item) => `${item.id}:${item.nextDue}:${item.isCardAF ? "card" : "manual"}`)).toEqual([
      "manual-fee:2026-05-01:manual",
      "card_2:2026-06-01:card",
    ]);
  });

  it("deduplicates generated annual fees only when durable card linkage matches", () => {
    const items = buildGroupedRenewalItems(
      [
        {
          id: "manual-linked-fee",
          linkedCardId: "card_1",
          name: "Chase Sapphire Annual Fee",
          amount: 95,
          interval: 1,
          intervalUnit: "years",
          nextDue: "2026-05-01",
          category: "subs",
        },
      ] as never[],
      [
        {
          id: "card_1",
          linkedCardId: "card_1",
          cardName: "Chase Sapphire",
          name: "Chase Sapphire Annual Fee",
          amount: 95,
          interval: 1,
          intervalUnit: "years",
          nextDue: "2026-05-01",
          isCardAF: true,
        },
      ] as never[],
      "2026-04-25"
    );

    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("manual-linked-fee");
  });

  it("hides inactive renewals by default and shows them when toggled on", () => {
    const items = [
      {
        name: "Netflix",
        amount: 20,
        interval: 1,
        intervalUnit: "months",
        category: "subs",
      },
      {
        name: "Old Gym",
        amount: 50,
        interval: 1,
        intervalUnit: "months",
        category: "subs",
        isCancelled: true,
      },
    ];

    const hiddenInactive = buildRenewalGroups(items as never[], {
      sortBy: "type",
      showInactive: false,
      categoryMeta,
    });
    const visibleInactive = buildRenewalGroups(items as never[], {
      sortBy: "type",
      showInactive: true,
      categoryMeta,
    });

    expect(hiddenInactive.some((group) => group.id === "inactive")).toBe(false);
    expect(hiddenInactive[0]?.items).toHaveLength(1);
    expect(visibleInactive.find((group) => group.id === "inactive")?.items).toHaveLength(1);
  });

  it("counts and normalizes active monthly cost using the same inactive rules as the UI", () => {
    const items = [
      {
        name: "Netflix",
        amount: 15,
        interval: 1,
        intervalUnit: "months",
      },
      {
        name: "Weekly Parking",
        amount: 20,
        interval: 1,
        intervalUnit: "weeks",
      },
      {
        name: "Dormant Entry",
        amount: 100,
        interval: 0,
        intervalUnit: "months",
      },
      {
        name: "Cancelled Service",
        amount: 25,
        interval: 1,
        intervalUnit: "months",
        isCancelled: true,
      },
    ];

    expect(countActiveRenewalItems(items as never[])).toBe(2);
    expect(countInactiveRenewalItems(items as never[])).toBe(2);
    expect(isInactiveRenewal(items[2] as never)).toBe(true);
    expect(calculateMonthlyRenewalTotal(items as never[])).toBeCloseTo(101.96, 1);
  });

  it("normalizes cadence aliases for monthly totals", () => {
    const items = [
      { name: "Weekly Alias", amount: 10, interval: 1, intervalUnit: "weekly" },
      { name: "Biweekly Alias", amount: 20, interval: 1, intervalUnit: "bi-weekly" },
      { name: "Quarterly Alias", amount: 90, interval: 1, intervalUnit: "quarterly" },
      { name: "Annual Alias", amount: 120, interval: 1, intervalUnit: "annual" },
    ];

    expect(calculateMonthlyRenewalTotal(items as never[])).toBeCloseTo(10 * (52.1775 / 12) + (20 / 2) * (52.1775 / 12) + 30 + 10, 1);
  });

  it("excludes skipped renewals from active counts and monthly projections", () => {
    const items = [
      { name: "Netflix", amount: 15, interval: 1, intervalUnit: "months" },
      {
        name: "Spotify",
        amount: 12,
        interval: 1,
        intervalUnit: "months",
        status: "skipped",
        originalRenewalDate: "2026-05-20",
        nextActiveRenewalDate: "2026-06-20",
      },
    ];

    expect(countActiveRenewalItems(items as never[])).toBe(1);
    expect(calculateMonthlyRenewalTotal(items as never[])).toBe(15);
  });

  it("builds parent subscription stacks and recomputes totals from children", () => {
    const items = buildGroupedRenewalItems(
      [
        { name: "iCloud+", amount: 2.99, interval: 1, intervalUnit: "months", chargedTo: "Apple", stackParentMerchant: "apple" },
        { name: "Apple Music", amount: 10.99, interval: 1, intervalUnit: "months", chargedTo: "Apple", stackParentMerchant: "apple" },
        { name: "Mystery Apple", amount: 4.99, interval: 1, intervalUnit: "months", chargedTo: "Apple", stackParentMerchant: "apple", stackChildStatus: "unidentified", stackReviewRequired: true },
        { name: "Amazon Prime", amount: 14.99, interval: 1, intervalUnit: "months", chargedTo: "Amazon", stackParentMerchant: "amazon", status: "skipped" },
      ] as never[],
      [],
      "2026-05-14"
    );

    const stacks = buildRenewalStackGroups(items);
    expect(stacks.find((stack) => stack.parentMerchant === "apple")).toMatchObject({
      parentName: "Apple",
      total: 18.97,
      childCount: 3,
      flags: ["review"],
    });
    expect(stacks.find((stack) => stack.parentMerchant === "amazon")).toMatchObject({
      total: 0,
      childCount: 1,
      flags: ["skipped"],
    });
  });

  it("normalizes mixed-cadence stack totals to one monthly run rate", () => {
    const items = buildGroupedRenewalItems(
      [
        { name: "iCloud+ 200GB", amount: 2.99, interval: 1, intervalUnit: "months", stackParentMerchant: "apple" },
        { name: "AppleCare", amount: 21.32, interval: 1, intervalUnit: "months", stackParentMerchant: "apple" },
        { name: "Hevy", amount: 3.26, interval: 1, intervalUnit: "months", stackParentMerchant: "apple" },
        { name: "Zepp Aura Premium", amount: 9.99, interval: 1, intervalUnit: "years", stackParentMerchant: "apple" },
      ] as never[],
      [],
      "2026-08-03"
    );

    expect(buildRenewalStackGroups(items)[0]).toMatchObject({
      parentMerchant: "apple",
      total: 28.4,
      childCount: 4,
    });
  });

  it("does not infer stack membership from a renewal name or payment merchant", () => {
    const items = buildGroupedRenewalItems(
      [
        { name: "Apple", amount: 9.99, interval: 1, intervalUnit: "months", chargedTo: "Apple Card" },
        { name: "Amazon", amount: 14.99, interval: 1, intervalUnit: "months", source: "Amazon" },
      ] as never[],
      [],
      "2026-05-14"
    );

    expect(buildRenewalStackGroups(items)).toEqual([]);
  });

  it("keeps explicit stack membership unchanged when only the renewal name changes", () => {
    const renamed = {
      id: "icloud",
      name: "Google",
      amount: 2.99,
      interval: 1,
      intervalUnit: "months",
      stackParentMerchant: "apple",
      stackParentName: "Apple",
    };

    const stacks = buildRenewalStackGroups(buildGroupedRenewalItems([renamed] as never[], [], "2026-05-14"));
    expect(stacks).toHaveLength(1);
    expect(stacks[0]).toMatchObject({
      parentMerchant: "apple",
      parentName: "Apple",
      childCount: 1,
    });
  });

  it("sorts subscriptions inside a stack using the active renewal sort mode", () => {
    const items = buildGroupedRenewalItems(
      [
        { name: "Later Amazon item", amount: 5, interval: 1, intervalUnit: "months", nextDue: "2026-06-20", stackParentMerchant: "amazon" },
        { name: "Expensive Amazon item", amount: 25, interval: 1, intervalUnit: "months", nextDue: "2026-06-15", stackParentMerchant: "amazon" },
        { name: "Early Amazon item", amount: 10, interval: 1, intervalUnit: "months", nextDue: "2026-06-01", stackParentMerchant: "amazon" },
      ] as never[],
      [],
      "2026-05-14"
    );

    expect(buildRenewalStackGroups(items, "date")[0]?.children.map((child) => child.name)).toEqual([
      "Early Amazon item",
      "Expensive Amazon item",
      "Later Amazon item",
    ]);
    expect(buildRenewalStackGroups(items, "amount")[0]?.children.map((child) => child.name)).toEqual([
      "Expensive Amazon item",
      "Early Amazon item",
      "Later Amazon item",
    ]);
  });

  it("supports manual grouping and ungrouping of a child subscription", () => {
    const grouped = assignRenewalToStack(
      { name: "YouTube Premium", amount: 13.99, interval: 1, intervalUnit: "months" },
      "google"
    );
    expect(grouped).toMatchObject({
      stackParentMerchant: "google",
      stackParentName: "Google",
      stackChildStatus: "identified",
    });

    const ungrouped = ungroupRenewalFromStack(grouped);
    expect(ungrouped.stackParentMerchant).toBeUndefined();
    expect(ungrouped.stackParentName).toBeUndefined();
  });

  it("persists custom stack metadata on child renewals and derives parent totals", () => {
    const custom = assignRenewalToCustomStack(
      { id: "netflix", name: "Netflix", amount: 19, interval: 1, intervalUnit: "months" },
      { id: "custom-stack-household", name: "Household streaming", createdAt: "2026-05-14T12:00:00.000Z", color: "#7c3aed" }
    );

    expect(custom).toMatchObject({
      customStackId: "custom-stack-household",
      customStackName: "Household streaming",
      stackParentName: "Household streaming",
    });

    const stacks = buildRenewalStackGroups(buildGroupedRenewalItems([custom], [], "2026-05-14"));
    expect(stacks[0]).toMatchObject({
      id: "custom-stack-household",
      parentName: "Household streaming",
      parentType: "custom",
      total: 19,
      childCount: 1,
    });
    expect(ungroupRenewalFromStack(custom).customStackId).toBeUndefined();
  });

  it("renders legacy demo categories that still count as active", () => {
    const groups = buildRenewalGroups(
      [
        { name: "Internet", amount: 68, interval: 1, intervalUnit: "months", category: "utilities" },
        { name: "Gym Membership", amount: 49, interval: 1, intervalUnit: "months", category: "health" },
        { name: "Spotify Family", amount: 19.99, interval: 1, intervalUnit: "months", category: "subs" },
      ] as never[],
      { sortBy: "type", showInactive: false, categoryMeta }
    );

    expect(groups.find((group) => group.id === "housing")?.items.map((item) => item.name)).toContain("Internet");
    expect(groups.find((group) => group.id === "medical")?.items.map((item) => item.name)).toContain("Gym Membership");
    expect(groups.find((group) => group.id === "subs")?.items.map((item) => item.name)).toContain("Spotify Family");
  });

  it("keeps inactive items hidden in alternate sort modes and separates them when shown", () => {
    const items = [
      {
        name: "Netflix",
        amount: 20,
        interval: 1,
        intervalUnit: "months",
      },
      {
        name: "Archived Item",
        amount: 10,
        interval: 1,
        intervalUnit: "months",
        archivedAt: "2026-04-01",
      },
    ];

    const hidden = buildRenewalGroups(items as never[], {
      sortBy: "amount",
      showInactive: false,
      categoryMeta,
    });
    const shown = buildRenewalGroups(items as never[], {
      sortBy: "amount",
      showInactive: true,
      categoryMeta,
    });

    expect(hidden[0]?.items).toHaveLength(1);
    expect(shown.find((group) => group.id === "sorted")?.items).toHaveLength(1);
    expect(shown.find((group) => group.id === "inactive")?.items.map((item) => item.name)).toEqual(["Archived Item"]);
  });
});
