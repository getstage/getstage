import { WhopClient, type Whop } from "@whop/sdk";
import { unwrapWebhook } from "@whop/sdk/helpers";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { httpAction, type ActionCtx } from "../../../_generated/server";
import { requireEnv } from "../../../helpers/env";
import { type BillingCycle, type Tier, TRIAL_CREDIT_CAP, configForPriceId, whopPlanIdForTier } from "../../credits/priceConfig";
import type { WhopSyncResult } from "./subscriptionMirror";

// New subscriptions sell through Whop. Stripe keeps serving the subscriptions that started there.

// Where Whop customers manage billing when their membership has no manage link of its own.
const WHOP_ORDERS_URL = "https://whop.com/@me/settings/orders";

// Statuses that keep credits live; anything else revokes them so AI runs fail closed (as with Stripe).
const ACTIVE_STATUSES = new Set(["active", "trialing"]);
// A paid charge fills the month while the membership runs. past_due is included: Whop can still show it
// for a moment after the retried charge went through.
const PAYABLE_STATUSES = new Set(["active", "trialing", "past_due"]);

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

/** The customer's own cancel: no further charges, the plan runs until the paid period (or trial) ends. */
export async function cancelWhopAtPeriodEnd(ctx: ActionCtx, userId: Id<"users">, membershipId: string) {
  const membership = await whop().memberships.cancel({ id: membershipId, cancel_at_period_end: true });
  await syncMembership(ctx, membership, userId);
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

export type WhopEvent = {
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

  await applyWhopEvent(ctx, event, request.headers.get("webhook-id") ?? `${event.type}:${event.data.id}`);
  return new Response("OK");
});

export async function applyWhopEvent(ctx: ActionCtx, event: WhopEvent, deliveryId: string) {
  const membershipId = membershipIdOf(event);
  if (!membershipId) return;
  const membership = await whop().memberships.retrieve({ id: membershipId });
  const userId = (membership.metadata?.userId as Id<"users"> | undefined) ?? (await linkStoreBuyer(ctx, membership));
  if (userId) await applyMembership(ctx, event, membership, userId, deliveryId);
}

/**
 * A purchase from Whop's store carries no Stage user: give the buyer's email its Stage account (created when
 * needed; signing in with that email opens it) and tag the membership, so later events carry the user.
 */
async function linkStoreBuyer(ctx: ActionCtx, membership: Whop.Membership) {
  if (configForPriceId(membership.variant_id)?.kind !== "subscription") return undefined;
  const email = (await latestPayment(membership.id))?.customer_email;
  if (!email) {
    console.error("Whop webhook: store purchase without a buyer email", { membershipId: membership.id });
    return undefined;
  }
  const userId: Id<"users"> = await ctx.runMutation(internal.billing.findOrCreateUserForEmail, { email });
  await whop().memberships.update({ id: membership.id, metadata: { ...membership.metadata, userId } });
  return userId;
}

async function latestPayment(membershipId: string) {
  const page = await whop().payments.list({ membership_id: membershipId, order: "created_at", direction: "desc", first: 1 });
  return page.data[0];
}

async function applyMembership(
  ctx: ActionCtx,
  event: WhopEvent,
  membership: Whop.Membership,
  userId: Id<"users">,
  deliveryId: string,
) {
  const trialing = membership.status === "trialing";
  const sync = await syncMembership(ctx, membership, userId);

  if (sync === "userGone") {
    console.error("Whop webhook: membership of a deleted account", { type: event.type, membershipId: membership.id });
    return;
  }

  // A payment never revokes: the membership's status can lag behind the charge that just went through.
  if (event.type === "payment.succeeded") {
    if (PAYABLE_STATUSES.has(membership.status)) await grantPaidMonth(ctx, userId, event.data.id, trialing);
    return;
  }

  if (!ACTIVE_STATUSES.has(membership.status)) {
    // past_due can trail the retried charge that settled it, so the latest charge decides; revoking then would
    // undo that charge's month. The credits also stay with another running plan (an old membership ending).
    const settled = membership.status === "past_due" && (await latestPayment(membership.id))?.status === "paid";
    if (sync === "onlyPlan" && !settled) {
      await ctx.runMutation(internal.credits.revokeCreditsForOwner, { ownerUserId: userId, idempotencyKey: `whop:${deliveryId}` });
    }
    return;
  }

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
}

function syncMembership(ctx: ActionCtx, membership: Whop.Membership, userId: Id<"users">): Promise<WhopSyncResult> {
  return ctx.runMutation(internal.billing.syncWhopMembership, {
    userId,
    membershipId: membership.id,
    whopUserId: membership.user_id ?? undefined,
    planId: membership.variant_id,
    whopStatus: membership.status,
    currentPeriodEndMs: toMs(membership.current_period_end),
    cancelAtPeriodEnd: membership.cancel_at_period_end,
    cancelReason: membership.cancellation_reason ?? undefined,
    trialStartedAtMs: membership.status === "trialing" ? toMs(membership.created_at) : undefined,
  });
}

/**
 * A paid charge fills the month: a signup without a trial, the first charge after the trial and every renewal.
 * The trial's own $0 signup charge doesn't (the trial grant covers it). Read from Whop, like the membership.
 */
async function grantPaidMonth(ctx: ActionCtx, userId: Id<"users">, paymentId: string, trialing: boolean) {
  const payment = await whop().payments.retrieve({ id: paymentId });
  const config = payment.variant_id ? configForPriceId(payment.variant_id) : undefined;
  const trialSignup = payment.billing_reason === "subscription_create" && trialing;
  if (payment.status !== "paid" || trialSignup || config?.kind !== "subscription") return;
  await ctx.runMutation(internal.credits.grantCreditsForOwner, {
    ownerUserId: userId,
    credits: config.monthlyCredits,
    reason: "monthly_grant",
    idempotencyKey: `whop:${payment.id}`,
  });
  await ctx.runMutation(internal.emails.recordEmailEvent, { userId, type: "payment_confirmed", metadata: payment.id });
}
