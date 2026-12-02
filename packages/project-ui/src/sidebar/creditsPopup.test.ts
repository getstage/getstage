import assert from "node:assert/strict";
import test from "node:test";
import { creditsPopupAfterBalance } from "./creditsPopup";

test("opens when the balance runs out", () => {
  assert.equal(creditsPopupAfterBalance(5, 0, 2_000), true);
});

test("closes when credits come back after running out", () => {
  assert.equal(creditsPopupAfterBalance(0, 10_000, 10_000), false);
});

test("closes when a run opened it with a few credits left and the user then subscribes", () => {
  assert.equal(creditsPopupAfterBalance(3, 10_003, 10_000), false);
});

test("leaves it alone when credits are spent or on the first load", () => {
  assert.equal(creditsPopupAfterBalance(30, 3, 2_000), null);
  assert.equal(creditsPopupAfterBalance(null, 3, 2_000), null);
});
