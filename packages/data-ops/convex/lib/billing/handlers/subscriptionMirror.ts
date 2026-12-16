import { v } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { now } from "../../../helpers/time";
import {
  type BillingCycle,
  type Tier,
  billingCycleForPriceId,
  configForPriceId,
  tierForPriceId,
} from "../../credits/priceConfig";

type AppSubscriptionStatus =
  | "active"
  | "trialing"
  | "cancelling"
  | "past_due"
  | "unpaid"
  | "incomplete"
  | "canceled"
  | "expired";

export function cancelReasonFromStripeSubscription(subscription: {
  cancellation_details?: {
    reason?: string | null;
    feedback?: string | null;
  } | null;
}): string | undefined {
  const details = subscription.cancellation_details;
  return details?.feedback ?? details?.reason ?? undefined;
}

export function trialStartedAtMsFromStripe(subscription: {
  trial_start?: number | null;
}): number | undefined {
  return typeof subscription.trial_start === "number"
    ? subscription.trial_start * 1000
    : undefined;
}

export const syncSubscriptionMirrorArgs = {
  userId: v.id("users"),
  stripeSubscriptionId: v.string(),
  stripeCustomerId: v.string(),
  stripePriceId: v.string(),
  stripeStatus: v.string(),
  currentPeriodEndMs: v.number(),
  cancelAtPeriodEnd: v.boolean(),
  cancelReason: v.optional(v.string()),
  trialStartedAtMs: v.optional(v.number()),
};

function mapSubscriptionStatus(
  stripeStatus: string,
  cancelAtPeriodEnd: boolean,
): AppSubscriptionStatus {
  if (cancelAtPeriodEnd && (stripeStatus === "active" || stripeStatus === "trialing")) {
    return "cancelling";
  }
  switch (stripeStatus) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "past_due":
      return "past_due";
    case "unpaid":
      return "unpaid";
    case "incomplete":
      return "incomplete";
    case "canceled":
      return "canceled";
    default:
      return "expired";
  }
}

/** Keep cancelReason only while the sub is actually exiting or already canceled. */
function resolveCancelReason(
  status: AppSubscriptionStatus,
  cancelAtPeriodEnd: boolean,
  cancelReason?: string,
): string | undefined {
  if (!cancelReason) {
    return undefined;
  }
  if (status === "canceled" || cancelAtPeriodEnd) {
    return cancelReason;
  }
  return undefined;
}

function resolvePlan(priceId: string, metadata?: Record<string, unknown> | null): Tier | null {
  const fromPrice = tierForPriceId(priceId);
  if (fromPrice) {
    return fromPrice;
  }
  const rawTier = metadata?.tier;
  if (rawTier === "start" || rawTier === "pro" || rawTier === "team") {
    return rawTier;
  }
  return null;
}

function resolveBillingCycle(
  priceId: string,
  metadata?: Record<string, unknown> | null,
): BillingCycle {
  const config = configForPriceId(priceId);
  if (config?.kind === "subscription") {
    return config.billingCycle;
  }
  const rawCycle = metadata?.billingCycle;
  if (rawCycle === "monthly" || rawCycle === "yearly") {
    return rawCycle;
  }
  return billingCycleForPriceId(priceId);
}

export async function syncSubscriptionMirrorHandler(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    stripeSubscriptionId: string;
    stripeCustomerId: string;
    stripePriceId: string;
    stripeStatus: string;
    currentPeriodEndMs: number;
    cancelAtPeriodEnd: boolean;
    cancelReason?: string;
    trialStartedAtMs?: number;
  },
) {
  const plan = resolvePlan(args.stripePriceId);
  if (!plan) {
    console.error("syncSubscriptionMirror: unknown priceId", {
      stripeSubscriptionId: args.stripeSubscriptionId,
      stripePriceId: args.stripePriceId,
    });
    // Keep the row's price current, so the old (known) price can't keep counting as the plan.
    const row = (await ctx.db.query("subscriptions").withIndex("by_user", (q) => q.eq("userId", args.userId)).collect())
      .find((entry) => entry.stripeSubscriptionId === args.stripeSubscriptionId);
    if (row) {
      await ctx.db.patch(row._id, {
        stripePriceId: args.stripePriceId,
        status: mapSubscriptionStatus(args.stripeStatus, args.cancelAtPeriodEnd),
        updatedAt: now(),
      });
    }
    await syncUserPlan(ctx, args.userId);
    return;
  }

  const billingCycle = resolveBillingCycle(args.stripePriceId);
  const status = mapSubscriptionStatus(args.stripeStatus, args.cancelAtPeriodEnd);
  const cancelReason = resolveCancelReason(
    status,
    args.cancelAtPeriodEnd,
    args.cancelReason,
  );
  const timestamp = now();

  const existing = await ctx.db
    .query("subscriptions")
    .withIndex("by_user", (q) => q.eq("userId", args.userId))
    .collect();
  const match = existing.find(
    (row) => row.stripeSubscriptionId === args.stripeSubscriptionId,
  );

  const trialStartedAt = args.trialStartedAtMs ?? match?.trialStartedAt;

  // NOTE: db.replace below drops every field not listed here. When adding new
  // optional fields to the `subscriptions` schema, also add them to this row
  // (or copy them from `match` if they are managed externally like payment fields).
  const row = {
    userId: args.userId,
    provider: "stripe" as const,
    plan,
    status,
    billingCycle,
    currentPeriodEnd: args.currentPeriodEndMs,
    cancelAtPeriodEnd: args.cancelAtPeriodEnd,
    stripeCustomerId: args.stripeCustomerId,
    stripeSubscriptionId: args.stripeSubscriptionId,
    stripePriceId: args.stripePriceId,
    ...(trialStartedAt !== undefined ? { trialStartedAt } : {}),
    ...(cancelReason ? { cancelReason } : {}),
    ...(match?.paymentMethodBrand ? { paymentMethodBrand: match.paymentMethodBrand } : {}),
    ...(match?.paymentMethodLast4 ? { paymentMethodLast4: match.paymentMethodLast4 } : {}),
    ...(match?.externalCustomerId ? { externalCustomerId: match.externalCustomerId } : {}),
    ...(match?.externalSubscriptionId
      ? { externalSubscriptionId: match.externalSubscriptionId }
      : {}),
    createdAt: match?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };

  if (match) {
    // replace so stale cancelReason is dropped when the sub is no longer exiting
    await ctx.db.replace(match._id, row);
  } else {
    await ctx.db.insert("subscriptions", row);
  }

  await syncUserPlan(ctx, args.userId);
}

// A Stripe row's price, or a Whop row's plan.
function priceIdOf(row: { stripePriceId?: string; externalPriceId?: string }) {
  return row.stripePriceId ?? row.externalPriceId;
}

// Statuses that still give the user their plan (cancelling = cancelled at period end, still paid up).
const PLAN_STATUSES = new Set<AppSubscriptionStatus>(["active", "trialing", "cancelling", "past_due"]);
const CREDIT_STATUSES = new Set<AppSubscriptionStatus>(["active", "trialing", "cancelling"]);

/**
 * The user's plan comes from their live subscriptions with a recognised price only (the same rule as
 * checkout and the billing screen), so a re-synced cancelled subscription or an unconfigured price can
 * never keep or bring back a plan. None = free.
 */
async function syncUserPlan(ctx: MutationCtx, userId: Id<"users">) {
  const user = await ctx.db.get(userId);
  if (!user) return;
  const rows = await ctx.db.query("subscriptions").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
  const live = rows
    .filter((row) => PLAN_STATUSES.has(row.status as AppSubscriptionStatus) && tierForPriceId(priceIdOf(row)))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const plan = (live && tierForPriceId(priceIdOf(live))) ?? "free";
  if (user.plan !== plan) await ctx.db.patch(userId, { plan, updatedAt: now() });
}

export const markSubscriptionMirrorCanceledArgs = {
  userId: v.id("users"),
  stripeSubscriptionId: v.string(),
  cancelReason: v.optional(v.string()),
};

export async function markSubscriptionMirrorCanceledHandler(
  ctx: MutationCtx,
  args: { userId: Id<"users">; stripeSubscriptionId: string; cancelReason?: string },
) {
  const existing = await ctx.db
    .query("subscriptions")
    .withIndex("by_user", (q) => q.eq("userId", args.userId))
    .collect();
  const match = existing.find(
    (row) => row.stripeSubscriptionId === args.stripeSubscriptionId,
  );
  if (!match) {
    return;
  }

  const timestamp = now();
  await ctx.db.patch(match._id, {
    status: "canceled",
    cancelAtPeriodEnd: false,
    ...(args.cancelReason ? { cancelReason: args.cancelReason } : {}),
    updatedAt: timestamp,
  });
  await syncUserPlan(ctx, args.userId);
}

export const syncWhopMembershipArgs = {
  userId: v.id("users"),
  membershipId: v.string(),
  whopUserId: v.optional(v.string()),
  planId: v.string(),
  whopStatus: v.string(),
  currentPeriodEndMs: v.number(),
  cancelAtPeriodEnd: v.boolean(),
  cancelReason: v.optional(v.string()),
  trialStartedAtMs: v.optional(v.number()),
};

/** Whether the user's credits hang on this membership alone, or another running plan of theirs keeps them. */
export type WhopSyncResult = "userGone" | "onlyPlan" | "otherPlanLive";

/** Mirrors a Whop membership into the user's subscription row, the same way Stripe subscriptions are mirrored. */
export async function syncWhopMembershipHandler(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    membershipId: string;
    whopUserId?: string;
    planId: string;
    whopStatus: string;
    currentPeriodEndMs: number;
    cancelAtPeriodEnd: boolean;
    cancelReason?: string;
    trialStartedAtMs?: number;
  },
): Promise<WhopSyncResult> {
  if (!(await ctx.db.get(args.userId))) return "userGone";
  const config = configForPriceId(args.planId);
  const rows = await ctx.db.query("subscriptions").withIndex("by_user", (q) => q.eq("userId", args.userId)).collect();
  const match = rows.find((row) => row.externalSubscriptionId === args.membershipId);
  // Only another known plan that may use credits (not past_due) keeps them.
  const result: WhopSyncResult = rows.some(
    (row) => row !== match && CREDIT_STATUSES.has(row.status as AppSubscriptionStatus) && tierForPriceId(priceIdOf(row)),
  )
    ? "otherPlanLive"
    : "onlyPlan";
  const status = mapSubscriptionStatus(args.whopStatus, args.cancelAtPeriodEnd);
  if (config?.kind !== "subscription") {
    console.error("syncWhopMembership: unknown Whop plan", { membershipId: args.membershipId, planId: args.planId });
    // Keep the row's plan current, so the old (known) plan can't keep counting.
    if (match) await ctx.db.patch(match._id, { externalPriceId: args.planId, status, updatedAt: now() });
    await syncUserPlan(ctx, args.userId);
    return result;
  }

  const cancelReason = resolveCancelReason(status, args.cancelAtPeriodEnd, args.cancelReason);
  const trialStartedAt = args.trialStartedAtMs ?? match?.trialStartedAt;
  const timestamp = now();
  const row = {
    userId: args.userId,
    provider: "whop" as const,
    plan: config.tier,
    status,
    billingCycle: config.billingCycle,
    currentPeriodEnd: args.currentPeriodEndMs,
    cancelAtPeriodEnd: args.cancelAtPeriodEnd,
    externalSubscriptionId: args.membershipId,
    externalPriceId: args.planId,
    ...(args.whopUserId ? { externalCustomerId: args.whopUserId } : {}),
    ...(trialStartedAt !== undefined ? { trialStartedAt } : {}),
    ...(cancelReason ? { cancelReason } : {}),
    createdAt: match?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };
  if (match) await ctx.db.replace(match._id, row);
  else await ctx.db.insert("subscriptions", row);
  await syncUserPlan(ctx, args.userId);
  return result;
}

export const listWhopSubscriptionsArgs = { userId: v.id("users") };

export async function listWhopSubscriptionsHandler(ctx: QueryCtx, args: { userId: Id<"users"> }) {
  const rows = await ctx.db.query("subscriptions").withIndex("by_user", (q) => q.eq("userId", args.userId)).collect();
  return rows.filter((row) => row.provider === "whop");
}
