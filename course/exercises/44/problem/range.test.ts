import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { checkClaim, citationFidelity, explainAnswer, explainClaim } from "./index.ts";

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

describe("minOverlap is never converted", () => {
  // An unsupported claim: 3 of its 6 content words appear in E1 (50%), below the default minOverlap of 0.6.
  const UNSUPPORTED = { text: "An unarranged overdraft costs nothing on weekends or holidays.", citations: ["E1"] };
  const flipping = () => {
    let reads = 0;
    return { valueOf: () => (reads++ === 0 ? 0.5 : 0) };
  };
  const NOT_NUMBERS: [string, () => unknown][] = [
    ["null", () => null],
    ['"0"', () => "0"],
    ['"0.6"', () => "0.6"],
    ["true", () => true],
    ["false", () => false],
    ["[0.5]", () => [0.5]],
    ["[]", () => []],
    ["{}", () => ({})],
    ["a flipping valueOf", flipping],
    ["new Number(0.5)", () => new Number(0.5)],
    ["0.5n", () => 5n],
  ];

  test("checkClaim, citationFidelity, explainClaim and explainAnswer refuse every non-number with a RangeError", () => {
    for (const [name, make] of NOT_NUMBERS) {
      assert.throws(() => checkClaim(UNSUPPORTED, PASSAGES, make() as number), RangeError, `checkClaim ${name}`);
      assert.throws(() => citationFidelity("An unarranged overdraft costs nothing on weekends or holidays [E1].", PASSAGES, make() as number), RangeError, `citationFidelity ${name}`);
      assert.throws(() => citationFidelity("", PASSAGES, make() as number), RangeError, `citationFidelity, empty answer, ${name}`);
      assert.throws(() => explainClaim(UNSUPPORTED, PASSAGES, make() as number), RangeError, `explainClaim ${name}`);
      assert.throws(() => explainAnswer("An unarranged overdraft costs nothing on weekends or holidays [E1].", PASSAGES, make() as number), RangeError, `explainAnswer ${name}`);
    }
  });

  test("so a value that would convert to 0 can't turn the unsupported claim into a supported one", () => {
    assert.equal(checkClaim(UNSUPPORTED, PASSAGES), "unsupported");
    assert.equal(checkClaim(UNSUPPORTED, PASSAGES, 0), "supported", "an explicit 0 accepts any overlap, by design");
    for (const value of [null, "0", false, []]) assert.throws(() => checkClaim(UNSUPPORTED, PASSAGES, value as unknown as number), RangeError, String(value));
  });
});
