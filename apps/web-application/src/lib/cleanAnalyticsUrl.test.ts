import assert from "node:assert/strict";
import test from "node:test";
import { cleanAnalyticsProperties, cleanAnalyticsUrl } from "./cleanAnalyticsUrl";

test("removes portal and invite tokens", () => {
  assert.equal(cleanAnalyticsUrl("https://getstage.co/portal/abc123/task/t1"), "https://getstage.co/portal/hidden/task/t1");
  assert.equal(cleanAnalyticsUrl("/invite/secret"), "/invite/hidden");
});

test("keeps campaign parameters and drops everything else", () => {
  assert.equal(
    cleanAnalyticsUrl("https://getstage.co/?utm_source=newsletter&ref=yt&code=123&state=s#token"),
    "https://getstage.co/?utm_source=newsletter&ref=yt",
  );
  assert.equal(cleanAnalyticsUrl("https://getstage.co/auth/desktop?redirect_uri=stage%3A%2F%2Fauth&state=s"), "https://getstage.co/auth/desktop");
});

test("cleans nested properties and leaves other values alone", () => {
  assert.deepEqual(
    cleanAnalyticsProperties({ $current_url: "https://getstage.co/invite/x?code=1", plan: "start", n: 1, $set_once: { $initial_pathname: "/portal/x" } }),
    { $current_url: "https://getstage.co/invite/hidden", plan: "start", n: 1, $set_once: { $initial_pathname: "/portal/hidden" } },
  );
});
