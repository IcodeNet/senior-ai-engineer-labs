import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { checkClaim, citationFidelity, explainClaim } from "./index.ts";

const PASSAGES = [{ id: "E1", text: "An unarranged overdraft costs 15 pounds a day." }];
const CLAIM = { text: "An unarranged overdraft costs 15 pounds a day.", citations: ["E1"] };
const OUT_OF_RANGE = [-0.01, 1.01, -Infinity, Infinity, Number.NaN];

describe("minOverlap is checked the same way everywhere", () => {
  test("checkClaim, citationFidelity and explainClaim refuse minOverlap outside [0, 1], with a RangeError", () => {
    for (const minOverlap of OUT_OF_RANGE) {
      assert.throws(() => checkClaim(CLAIM, PASSAGES, minOverlap), RangeError, `checkClaim ${minOverlap}`);
      assert.throws(() => checkClaim({ text: "x", citations: [] }, PASSAGES, minOverlap), RangeError, `checkClaim checks before the uncited shortcut, ${minOverlap}`);
      assert.throws(() => citationFidelity("An unarranged overdraft costs 15 pounds a day [E1].", PASSAGES, minOverlap), RangeError, `citationFidelity ${minOverlap}`);
      assert.throws(() => citationFidelity("", PASSAGES, minOverlap), RangeError, `citationFidelity checks even an empty answer, ${minOverlap}`);
      assert.throws(() => explainClaim(CLAIM, PASSAGES, minOverlap), RangeError, `explainClaim ${minOverlap}`);
    }
  });

  test("the ends of the range are accepted", () => {
    for (const minOverlap of [0, 1]) {
      assert.equal(checkClaim(CLAIM, PASSAGES, minOverlap), "supported");
      assert.equal(citationFidelity("An unarranged overdraft costs 15 pounds a day [E1].", PASSAGES, minOverlap).grounded, true);
    }
  });
});
