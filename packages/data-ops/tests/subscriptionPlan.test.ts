import { afterEach, beforeEach, expect, test } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");
const sync = makeFunctionReference<"mutation">("billing:syncSubscriptionMirror");
const SOLO = "price_solo_monthly";

const WHOP_SOLO = "plan_solo_monthly";

beforeEach(() => {
  process.env.STRIPE_SOLO_MONTHLY_PRICE_ID = SOLO;
  process.env.WHOP_SOLO_MONTHLY_PLAN_ID = WHOP_SOLO;
});
afterEach(() => {
  delete process.env.STRIPE_SOLO_MONTHLY_PRICE_ID;
  delete process.env.WHOP_SOLO_MONTHLY_PLAN_ID;
});

const syncArgs = (userId: unknown, stripeSubscriptionId: string, stripeStatus: string) =>
  ({ userId, stripeSubscriptionId, stripeCustomerId: "cus_1", stripePriceId: SOLO, stripeStatus, currentPeriodEndMs: 1, cancelAtPeriodEnd: false });

test("syncing a cancelled subscription never brings the plan back; a live one keeps it", async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", { name: "Owner", plan: "start" }));

  await t.mutation(sync, syncArgs(userId, "sub_old", "canceled"));
  expect((await t.run((ctx) => ctx.db.get(userId)))?.plan).toBe("free");

  await t.mutation(sync, syncArgs(userId, "sub_new", "trialing"));
  await t.mutation(sync, syncArgs(userId, "sub_old", "canceled"));
  expect((await t.run((ctx) => ctx.db.get(userId)))?.plan).toBe("start");
});

test("a live subscription that moves to an unconfigured price no longer counts as a plan", async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", { name: "Owner", plan: "free" }));

  await t.mutation(sync, syncArgs(userId, "sub_1", "active"));
  expect((await t.run((ctx) => ctx.db.get(userId)))?.plan).toBe("start");

  await t.mutation(sync, { ...syncArgs(userId, "sub_1", "active"), stripePriceId: "price_not_configured" });
  expect((await t.run((ctx) => ctx.db.get(userId)))?.plan).toBe("free");
});

test("a Whop membership gives its plan, and loses it once canceled", async () => {
  const syncWhop = makeFunctionReference<"mutation">("billing:syncWhopMembership");
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", { name: "Owner", plan: "free" }));
  const membership = (whopStatus: string) =>
    ({ userId, membershipId: "mem_1", planId: WHOP_SOLO, whopStatus, currentPeriodEndMs: 1, cancelAtPeriodEnd: false });

  expect(await t.mutation(syncWhop, membership("trialing"))).toBe("onlyPlan");
  expect((await t.run((ctx) => ctx.db.get(userId)))?.plan).toBe("start");

  expect(await t.mutation(syncWhop, membership("canceled"))).toBe("onlyPlan");
  expect((await t.run((ctx) => ctx.db.get(userId)))?.plan).toBe("free");
});

test("an old Whop membership ending says the user's new membership still gives a plan", async () => {
  const syncWhop = makeFunctionReference<"mutation">("billing:syncWhopMembership");
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", { name: "Owner", plan: "free" }));
  const membership = (membershipId: string, whopStatus: string) =>
    ({ userId, membershipId, planId: WHOP_SOLO, whopStatus, currentPeriodEndMs: 1, cancelAtPeriodEnd: false });

  await t.mutation(syncWhop, membership("mem_old", "active"));
  await t.mutation(syncWhop, membership("mem_new", "active"));
  // The webhook keeps the credits when this is true.
  expect(await t.mutation(syncWhop, membership("mem_old", "canceled"))).toBe("otherPlanLive");
  expect((await t.run((ctx) => ctx.db.get(userId)))?.plan).toBe("start");
});

test("a past-due Whop membership doesn't keep another membership's credits", async () => {
  const syncWhop = makeFunctionReference<"mutation">("billing:syncWhopMembership");
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", { name: "Owner", plan: "free" }));
  const membership = (membershipId: string, whopStatus: string) =>
    ({ userId, membershipId, planId: WHOP_SOLO, whopStatus, currentPeriodEndMs: 1, cancelAtPeriodEnd: false });

  await t.mutation(syncWhop, membership("mem_a", "past_due"));
  expect(await t.mutation(syncWhop, membership("mem_b", "past_due"))).toBe("onlyPlan");
});

test("a Whop event for a deleted account writes nothing", async () => {
  const syncWhop = makeFunctionReference<"mutation">("billing:syncWhopMembership");
  const t = convexTest(schema, modules);
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", { name: "Gone", plan: "free" });
    await ctx.db.delete(id);
    return id;
  });
  const args = { userId, membershipId: "mem_1", planId: WHOP_SOLO, whopStatus: "canceled", currentPeriodEndMs: 1, cancelAtPeriodEnd: false };
  expect(await t.mutation(syncWhop, args)).toBe("userGone");
  expect(await t.run((ctx) => ctx.db.query("subscriptions").collect())).toEqual([]);
});
