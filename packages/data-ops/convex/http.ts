import type { ActionCtx } from "./_generated/server";
import { httpAction } from "./_generated/server";
import { HttpRouterWithHono, type HonoWithConvex } from "convex-helpers/server/hono";
import { registerRoutes, type StripeComponent } from "@convex-dev/stripe";
import { components } from "./_generated/api";
import { auth } from "./auth";
import { apiApp } from "./api";
import { connectCallback, connectWebhook } from "./integrations/stripeConnect";
import { detailsConnectCallback, figmaConnectCallback, mobbinConnectCallback, notionConnectCallback, referoConnectCallback } from "./integrations/contentPlatforms";
import { creditWebhookEvents } from "./lib/billing/handlers/webhooks";
import { whopWebhook } from "./lib/billing/handlers/whop";
import { resend } from "./lib/emails/client";
import { unsubscribeHandler } from "./lib/emails/unsubscribe";
import { exchangeConnectCode } from "./developer/mcpConnect";
import { detailsProxy, mobbinProxy, referoProxy } from "./integrations/referenceProxy";

// convex-helpers' HonoWithConvex type also carries Hono "Variables"; the API app uses none, so the shapes match at runtime.
const http = new HttpRouterWithHono(apiApp as unknown as HonoWithConvex<ActionCtx>);
auth.addHttpRoutes(http);
registerRoutes(http, (components as { stripe: StripeComponent }).stripe, {
  webhookPath: "/stripe/webhook",
  events: { ...creditWebhookEvents },
});
http.route({
  path: "/whop/webhook",
  method: "POST",
  handler: whopWebhook,
});
http.route({
  path: "/stripe/connect/callback",
  method: "GET",
  handler: connectCallback,
});
http.route({
  path: "/stripe/connect/webhook",
  method: "POST",
  handler: connectWebhook,
});
http.route({
  path: "/integrations/notion/callback",
  method: "GET",
  handler: notionConnectCallback,
});
http.route({
  path: "/integrations/figma/callback",
  method: "GET",
  handler: figmaConnectCallback,
});
http.route({
  path: "/integrations/mobbin/callback",
  method: "GET",
  handler: mobbinConnectCallback,
});
http.route({
  path: "/integrations/refero/callback",
  method: "GET",
  handler: referoConnectCallback,
});
http.route({
  path: "/integrations/details/callback",
  method: "GET",
  handler: detailsConnectCallback,
});

// Resend delivery feedback (delivered/bounced/opened) → updates scheduledEmails
// rows via the onEmailEvent callback. Create this webhook in the Resend dashboard
// pointing at {CONVEX_SITE_URL}/resend-webhook with all email.* events enabled.
http.route({
  path: "/resend-webhook",
  method: "POST",
  handler: httpAction(async (ctx, req) => resend.handleResendEventWebhook(ctx, req)),
});

// One-click unsubscribe landing page linked from every email footer.
http.route({
  path: "/emails/unsubscribe",
  method: "GET",
  handler: unsubscribeHandler,
});

// The MCP server redeems a one-time connect code for the user's MCP key.
http.route({
  path: "/mcp/connect/token",
  method: "POST",
  handler: exchangeConnectCode,
});

// Design library MCP relays for Stage for Mac's engine: Mobbin and Details with the user's own account, Refero with Stage's key.
http.route({
  path: "/integrations/refero/mcp",
  method: "POST",
  handler: referoProxy,
});
http.route({
  path: "/integrations/details/mcp",
  method: "POST",
  handler: detailsProxy,
});
http.route({
  path: "/integrations/mobbin/mcp",
  method: "POST",
  handler: mobbinProxy,
});

export default http;
