import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

const whop = { membership: vi.fn(), payment: vi.fn(), payments: vi.fn(), update: vi.fn(), cancel: vi.fn() };
vi.mock("@whop/sdk", () => ({
  WhopClient: class {
    memberships = { retrieve: whop.membership, update: whop.update, cancel: whop.cancel };
    payments = { retrieve: whop.payment, list: whop.payments };
  },
}));
vi.mock("../convex/helpers/env", () => ({
  getEnv: (name: string) => ({ WHOP_SOLO_MONTHLY_PLAN_ID: "plan_solo" })[name],
  requireEnv: () => "key",
}));

const { applyWhopEvent, cancelWhopAtPeriodEnd } = await import("../convex/lib/billing/handlers/whop");

function fakeCtx(sync: string) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const ctx = {
    runMutation: vi.fn(async (ref: Parameters<typeof getFunctionName>[0], args: Record<string, unknown>) => {
      calls.push({ name: getFunctionName(ref), args });
      if (getFunctionName(ref).endsWith("findOrCreateUserForEmail")) return "user_store";
      return getFunctionName(ref).endsWith("syncWhopMembership") ? sync : undefined;
    }),
    scheduler: { runAfter: vi.fn() },
  };
  const credits = () =>
    calls.filter((call) => /(grant|revoke)CreditsForOwner$/.test(call.name)).map((call) => ({ name: call.name.split(":")[1], ...call.args }));
  return { ctx: ctx as never, credits, calls };
}

const membership = (status: string) => ({
  id: "mem_1",
  status,
  variant_id: "plan_solo",
  metadata: { userId: "user_1" },
  user_id: "user_w",
  current_period_end: null,
  cancel_at_period_end: false,
  cancellation_reason: null,
  created_at: "2026-12-16T19:00:00Z",
});
const payment = (billing_reason: string) => ({ id: "pay_1", status: "paid", billing_reason, variant_id: "plan_solo" });
const paid = { type: "payment.succeeded", data: { id: "pay_1", membership_id: "mem_1" } };

beforeEach(() => {
  for (const fn of Object.values(whop)) fn.mockReset();
});

describe("Whop payments", () => {
  test("the trial's $0 signup charge grants no month", async () => {
    whop.membership.mockResolvedValue(membership("trialing"));
    whop.payment.mockResolvedValue(payment("subscription_create"));
    const { ctx, credits } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, paid, "d1");
    expect(credits()).toEqual([]);
  });

  test("the first charge after the trial fills the month, also while Whop still says trialing", async () => {
    whop.membership.mockResolvedValue(membership("trialing"));
    whop.payment.mockResolvedValue(payment("subscription_cycle"));
    const { ctx, credits } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, paid, "d1");
    expect(credits()).toEqual([
      { name: "grantCreditsForOwner", ownerUserId: "user_1", credits: 2000, reason: "monthly_grant", idempotencyKey: "whop:pay_1" },
    ]);
  });

  test("a signup without a trial fills the month", async () => {
    whop.membership.mockResolvedValue(membership("active"));
    whop.payment.mockResolvedValue(payment("subscription_create"));
    const { ctx, credits } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, paid, "d1");
    expect(credits()).toMatchObject([{ name: "grantCreditsForOwner", credits: 2000 }]);
  });

  test("a retried charge that went through fills the month, though Whop still says past_due", async () => {
    whop.membership.mockResolvedValue(membership("past_due"));
    whop.payment.mockResolvedValue(payment("subscription_cycle"));
    const { ctx, credits } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, paid, "d1");
    expect(credits()).toMatchObject([{ name: "grantCreditsForOwner", credits: 2000 }]);
  });

  test("a late payment event for an ended membership grants nothing", async () => {
    whop.membership.mockResolvedValue(membership("canceled"));
    whop.payment.mockResolvedValue(payment("subscription_cycle"));
    const { ctx, credits } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, paid, "d1");
    expect(credits()).toEqual([]);
  });
});

describe("Whop memberships", () => {
  const updated = { type: "membership.updated", data: { id: "mem_1" } };

  test("a past-due membership loses its credits", async () => {
    whop.membership.mockResolvedValue(membership("past_due"));
    whop.payments.mockResolvedValue({ data: [{ id: "pay_2", status: "open" }] });
    const { ctx, credits } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, updated, "d1");
    expect(credits()).toEqual([{ name: "revokeCreditsForOwner", ownerUserId: "user_1", idempotencyKey: "whop:d1" }]);
  });

  test("an old membership ending leaves the running plan's credits", async () => {
    whop.membership.mockResolvedValue(membership("canceled"));
    const { ctx, credits } = fakeCtx("otherPlanLive");
    await applyWhopEvent(ctx, updated, "d1");
    expect(credits()).toEqual([]);
  });

  test("a deleted account gets no credits", async () => {
    whop.membership.mockResolvedValue(membership("trialing"));
    const { ctx, credits } = fakeCtx("userGone");
    await applyWhopEvent(ctx, { type: "membership.activated", data: { id: "mem_1" } }, "d1");
    expect(credits()).toEqual([]);
  });
});

describe("Whop races and store purchases", () => {
  test("a past_due status trailing the charge that settled it keeps the month", async () => {
    whop.membership.mockResolvedValue(membership("past_due"));
    whop.payments.mockResolvedValue({ data: [{ id: "pay_2", status: "paid" }] });
    const { ctx, credits } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, { type: "membership.updated", data: { id: "mem_1" } }, "d1");
    expect(credits()).toEqual([]);
  });

  test("a purchase from Whop's store gets the buyer's Stage account and its credits", async () => {
    whop.membership.mockResolvedValue({ ...membership("active"), metadata: {} });
    whop.payments.mockResolvedValue({ data: [{ id: "pay_1", status: "paid", customer_email: "Buyer@Example.com" }] });
    whop.payment.mockResolvedValue(payment("subscription_create"));
    const { ctx, credits, calls } = fakeCtx("onlyPlan");
    await applyWhopEvent(ctx, paid, "d1");
    expect(calls.find((call) => call.name.endsWith("findOrCreateUserForEmail"))?.args).toEqual({ email: "Buyer@Example.com" });
    expect(whop.update).toHaveBeenCalledWith({ id: "mem_1", metadata: { userId: "user_store" } });
    expect(credits()).toMatchObject([{ name: "grantCreditsForOwner", ownerUserId: "user_store", credits: 2000 }]);
  });
});

describe("Cancel from Stage", () => {
  test("cancels at period end and mirrors it at once, credits untouched", async () => {
    whop.cancel.mockResolvedValue({ ...membership("active"), cancel_at_period_end: true });
    const { ctx, credits, calls } = fakeCtx("onlyPlan");
    await cancelWhopAtPeriodEnd(ctx, "user_1" as never, "mem_1");
    expect(whop.cancel).toHaveBeenCalledWith({ id: "mem_1", cancel_at_period_end: true });
    expect(calls).toMatchObject([
      { name: "billing:syncWhopMembership", args: { userId: "user_1", membershipId: "mem_1", cancelAtPeriodEnd: true } },
    ]);
    expect(credits()).toEqual([]);
  });
});
