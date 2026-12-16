import { WhopClient, type Whop } from "@whop/sdk";
import { unwrapWebhook } from "@whop/sdk/helpers";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { httpAction, type ActionCtx } from "../../../_generated/server";
import { requireEnv } from "../../../helpers/env";
import { type BillingCycle, type Tier, TRIAL_CREDIT_CAP, configForPriceId, whopPlanIdForTier } from "../../credits/priceConfig";

// New subscriptions sell through Whop. Stripe keeps serving the subscriptions that started there.

// Where Whop customers manage billing when their membership has no manage link of its own.
const WHOP_ORDERS_URL = "https://whop.com/@me/settings/orders";

// Statuses that keep credits live; anything else revokes them so AI runs fail closed (as with Stripe).
const ACTIVE_STATUSES = new Set(["active", "trialing"]);

function whop() {
  return new WhopClient({ token: requireEnv("WHOP_API_KEY") });
}

/** A Whop checkout link for a plan. Whop copies the metadata (with the Stage userId) onto the membership. */
export async function createWhopCheckout(
  tier: Tier,
  billingCycle: BillingCycle,
  metadata: Record<string, string>,
  redirectUrl: string,
) {
  const checkout = await whop().checkoutConfigurations.create({
    variant_id: whopPlanIdForTier(tier, billingCycle),
    metadata,
    redirect_url: redirectUrl,
  });
  if (!checkout.purchase_url) throw new Error("Whop returned no checkout link.");
  return { sessionId: checkout.id, url: checkout.purchase_url };
}

/** Where the customer cancels or updates their card. */
export async function whopManageUrl(membershipId: string) {
  const membership = await whop().memberships.retrieve({ id: membershipId });
  return membership.manage_url ?? WHOP_ORDERS_URL;
}

export async function cancelWhopMembership(membershipId: string) {
  await whop().memberships.cancel({ id: membershipId, cancel_at_period_end: false });
}

// The "Share on X" reward: $29 off one Solo monthly payment, usable once. Returns the promo code id.
export async function createWhopRewardCode(code: string, expiresAt: Date) {
  const promo = await whop().promoCodes.create({
    account_id: requireEnv("WHOP_ACCOUNT_ID"),
    code,
    promo_type: "flat_amount",
    amount_off: 29,
    base_currency: "usd",
    promo_duration_months: 1,
    variant_ids: [whopPlanIdForTier("start", "monthly")],
    stock: 1,
    one_per_customer: true,
    new_users_only: false,
    expires_at: expiresAt.toISOString(),
  });
  return promo.id;
}

export async function deactivateWhopPromoCode(id: string) {
  await whop().promoCodes.deactivate({ id });
}

type WhopEvent = {
  type: string;
  data: { id: string; membership_id?: string | null; membership?: { id: string } | null };
};

function membershipIdOf(event: WhopEvent) {
  if (event.type.startsWith("membership.")) return event.data.id;
  return event.data.membership_id ?? event.data.membership?.id ?? null;
}

function toMs(iso: string | null) {
  return iso ? Date.parse(iso) : 0;
}

/**
 * Whop webhook. Every event re-reads the membership from Whop, so Stage never trusts a payload shape,
 * then mirrors it and moves credits. Credit writes are idempotent, so Whop's retries are safe.
 */
export const whopWebhook = httpAction(async (ctx, request) => {
  let event: WhopEvent;
  try {
    event = unwrapWebhook<WhopEvent>(await request.text(), {
      headers: Object.fromEntries(request.headers),
      key: requireEnv("WHOP_WEBHOOK_SECRET"),
    });
  } catch (error) {
    console.error("Whop webhook: invalid signature", error);
    return new Response("Invalid signature", { status: 400 });
  }

  const membershipId = membershipIdOf(event);
  if (membershipId) {
    const membership = await whop().memberships.retrieve({ id: membershipId });
    await applyMembership(ctx, event, membership, request.headers.get("webhook-id") ?? `${event.type}:${event.data.id}`);
  }
  return new Response("OK");
});

async function applyMembership(ctx: ActionCtx, event: WhopEvent, membership: Whop.Membership, deliveryId: string) {
  const userId = membership.metadata?.userId as Id<"users"> | undefined;
  if (!userId) {
    console.error("Whop webhook: membership without a Stage userId", { type: event.type, membershipId: membership.id });
    return;
  }

  const trialing = membership.status === "trialing";
  const otherPlanLive: boolean = await ctx.runMutation(internal.billing.syncWhopMembership, {
    userId,
    membershipId: membership.id,
    whopUserId: membership.user_id ?? undefined,
    planId: membership.variant_id,
    whopStatus: membership.status,
    currentPeriodEndMs: toMs(membership.current_period_end),
    cancelAtPeriodEnd: membership.cancel_at_period_end,
    cancelReason: membership.cancellation_reason ?? undefined,
    trialStartedAtMs: trialing ? toMs(membership.created_at) : undefined,
  });

  if (!ACTIVE_STATUSES.has(membership.status)) {
    // The credits belong to the plan that's running now: an old membership ending (after a re-subscribe) leaves them.
    if (!otherPlanLive) {
      await ctx.runMutation(internal.credits.revokeCreditsForOwner, { ownerUserId: userId, idempotencyKey: `whop:${deliveryId}` });
    }
    return;
  }

  const config = configForPriceId(membership.variant_id);
  if (event.type === "membership.activated") {
    // Fires again on renewals; the trial grant is keyed on the membership, the invites are taken once.
    if (trialing) {
      await ctx.runMutation(internal.credits.grantCreditsForOwner, {
        ownerUserId: userId,
        credits: TRIAL_CREDIT_CAP,
        reason: "trial_grant",
        idempotencyKey: `whop-trial:${membership.id}`,
      });
      await ctx.runMutation(internal.emails.recordEmailEvent, { userId, type: "trial_started", metadata: membership.id });
    }
    await ctx.scheduler.runAfter(0, internal.workspaceMembers.invitePendingTeammates, { ownerUserId: userId });
  }

  // A paid charge (first payment or renewal) fills the month. The trial's $0 charge leaves the membership trialing.
  if (event.type === "payment.succeeded" && !trialing && config?.kind === "subscription") {
    await ctx.runMutation(internal.credits.grantCreditsForOwner, {
      ownerUserId: userId,
      credits: config.monthlyCredits,
      reason: "monthly_grant",
      idempotencyKey: `whop:${event.data.id}`,
    });
    await ctx.runMutation(internal.emails.recordEmailEvent, { userId, type: "payment_confirmed", metadata: event.data.id });
  }
}
