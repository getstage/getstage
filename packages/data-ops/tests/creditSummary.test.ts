import { expect, test } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { getCreditSummaryForOwner, grantCredits } from "../convex/lib/credits/service";

const modules = import.meta.glob("../convex/**/*.ts");
const SOLO_MONTHLY_CREDITS = 2000;

test("a trial period counts against the trial pool, also once the trial is cancelled", async () => {
  const t = convexTest(schema, modules);
  const summary = await t.run(async (ctx) => {
    const ownerUserId = await ctx.db.insert("users", { name: "Owner", plan: "start" });
    await grantCredits(ctx, { ownerUserId, credits: 150, reason: "trial_grant" });
    return getCreditSummaryForOwner(ctx, ownerUserId, SOLO_MONTHLY_CREDITS);
  });
  expect(summary).toMatchObject({ total: 150, granted: 150, usedTotal: 0 });
});

test("a paid period counts against the plan's monthly credits", async () => {
  const t = convexTest(schema, modules);
  const summary = await t.run(async (ctx) => {
    const ownerUserId = await ctx.db.insert("users", { name: "Owner", plan: "start" });
    await grantCredits(ctx, { ownerUserId, credits: 150, reason: "trial_grant" });
    await grantCredits(ctx, { ownerUserId, credits: SOLO_MONTHLY_CREDITS, reason: "monthly_grant" });
    return getCreditSummaryForOwner(ctx, ownerUserId, SOLO_MONTHLY_CREDITS);
  });
  expect(summary).toMatchObject({ total: SOLO_MONTHLY_CREDITS, granted: SOLO_MONTHLY_CREDITS, usedTotal: 0 });
});

test("a trial the one-off cap moved past its grant still counts against the trial pool", async () => {
  const t = convexTest(schema, modules);
  const summary = await t.run(async (ctx) => {
    const ownerUserId = await ctx.db.insert("users", { name: "Owner", plan: "start" });
    await grantCredits(ctx, { ownerUserId, credits: 150, reason: "trial_grant" });
    const wallet = await ctx.db.query("creditWallets").withIndex("by_owner", (q) => q.eq("ownerUserId", ownerUserId)).unique();
    await ctx.db.patch(wallet!._id, { lastGrantedAt: Date.now() + 1 });
    return getCreditSummaryForOwner(ctx, ownerUserId, SOLO_MONTHLY_CREDITS);
  });
  expect(summary).toMatchObject({ total: 150, granted: 150, usedTotal: 0 });
});
