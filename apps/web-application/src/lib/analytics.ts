import type { PostHog } from "posthog-js";
import { cleanAnalyticsProperties } from "@/lib/cleanAnalyticsUrl";

// Website analytics (PostHog EU, same project as Stage for Mac). Signing in links the
// anonymous visit to the Stage user ID. The Mac app uses the same ID, and so does the
// metadata on every checkout, so a sale can be traced back to where the visitor came from.
const posthogKey = import.meta.env.VITE_POSTHOG_KEY?.trim();
const LIVE_HOSTS = new Set(["getstage.co", "www.getstage.co"]);

let client: Promise<PostHog | null> | undefined;

/** Loads PostHog after the page, and only on the live website. */
function getClient() {
  if (typeof window === "undefined" || !posthogKey || !LIVE_HOSTS.has(window.location.hostname)) return null;
  client ??= import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(posthogKey, {
        api_host: "https://eu.i.posthog.com",
        defaults: "2025-05-24", // also counts page changes inside the single-page app
        // Page views and named events only: clicks, recordings and heatmaps could show client data
        // from the web app, and flags and surveys are not used here.
        autocapture: false,
        disable_session_recording: true,
        capture_heatmaps: false,
        capture_dead_clicks: false,
        capture_performance: false,
        capture_exceptions: false,
        disable_surveys: true,
        advanced_disable_flags: true,
        before_send: (event) =>
          event && {
            ...event,
            properties: cleanAnalyticsProperties(event.properties),
            ...(event.$set ? { $set: cleanAnalyticsProperties(event.$set) } : {}),
            ...(event.$set_once ? { $set_once: cleanAnalyticsProperties(event.$set_once) } : {}),
          },
      });
      return posthog;
    })
    .catch(() => null); // blocked or offline: the website works without analytics
  return client;
}

export function startAnalytics() {
  void getClient();
}

export function identifyUser(user: { id: string; email: string }) {
  void getClient()?.then((posthog) => posthog?.identify(user.id, { email: user.email }));
}

/** After signing out, the next visitor in this browser is somebody else. */
export function resetAnalyticsUser() {
  void getClient()?.then((posthog) => posthog?.reset());
}

export function captureEvent(name: string, properties?: Record<string, unknown>) {
  void getClient()?.then((posthog) => posthog?.capture(name, properties));
}

/** Same event, at most once per browser session for this key. */
export function captureEventOnce(name: string, key: string, properties?: Record<string, unknown>) {
  const storageKey = `analytics_event:${key}`;
  try {
    if (sessionStorage.getItem(storageKey)) return;
    sessionStorage.setItem(storageKey, "1");
  } catch {
    // Storage blocked: a repeated event beats a missing one.
  }
  captureEvent(name, properties);
}
