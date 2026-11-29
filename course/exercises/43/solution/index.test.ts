import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { NORTHBANK_SET, type LabelledItem } from "./dataset.ts";
import { cohenKappa, fnv1a, governedSlugs, jaccard, leakage, normaliseQuestion, splitSet, uncovered, validateSet } from "./index.ts";

const ASOF = "2026-11-28";
const item = (over: Partial<LabelledItem>): LabelledItem => ({ id: "x1", question: "How do I close my account?", group: "close", origin: "author", answerable: true, grades: { "isa-allowance": 3 }, ...over });

describe("what labels may point at", () => {
  test("only approved, in-date answers are labelling targets", () => {
    const slugs = governedSlugs(ASOF);
    assert.ok(slugs.has("overdraft-fees"));
    for (const s of ["overdraft-fees-2027", "paper-statements", "savings-rate-2027"]) assert.ok(!slugs.has(s), s);
    assert.ok(governedSlugs("2027-03-01").has("savings-rate-2027"));
  });

  test("the Northbank set is valid and covers every governed answer", () => {
    assert.deepEqual(validateSet(NORTHBANK_SET, ASOF), []);
    assert.deepEqual(uncovered(NORTHBANK_SET, ASOF), []);
    assert.deepEqual(uncovered(NORTHBANK_SET.filter((i) => !("isa-allowance" in i.grades)), ASOF), ["isa-allowance"]);
  });
});

describe("validating items", () => {
  test("duplicates are caught by id and by normalised question", () => {
    assert.equal(normaliseQuestion("  What's the  RATE? "), "what s the rate");
    assert.deepEqual(validateSet([item({}), item({})], ASOF), ["x1: duplicate id", "x1: same question as x1"]);
    assert.deepEqual(validateSet([item({}), item({ id: "x2", question: "how do I close my account" })], ASOF), ["x2: same question as x1"]);
  });

  test("a label on a draft, retired, future or unknown answer is refused", () => {
    assert.deepEqual(validateSet([item({ grades: { "overdraft-fees-2027": 3 } })], ASOF), ["x1: overdraft-fees-2027 is not an approved, in-date answer"]);
    assert.match(validateSet([item({ grades: { "savings-rate-2027": 3 } })], ASOF)[0], /not an approved, in-date answer/);
    assert.match(validateSet([item({ grades: { nope: 3 } })], ASOF)[0], /nope/);
  });

  test("grades are integers from 0 to 3, and answerability matches the labels", () => {
    assert.match(validateSet([item({ grades: { "isa-allowance": 5 } })], ASOF)[0], /integer from 0 to 3/);
    assert.deepEqual(validateSet([item({ grades: { "isa-allowance": 0 } })], ASOF), ["x1: answerable but no relevant answer is labelled"]);
    assert.deepEqual(validateSet([item({ answerable: false })], ASOF), ["x1: unanswerable but has relevant labels"]);
    assert.deepEqual(validateSet([item({ answerable: false, grades: {} })], ASOF), []);
    assert.deepEqual(validateSet([item({ question: " ?! ", group: "" })], ASOF), ["x1: empty question", "x1: no intent group"]);
  });
});

describe("splitting without leakage", () => {
  const make = () => splitSet(NORTHBANK_SET, { heldOutShare: 0.3, seed: "northbank-v1" });

  test("the split is deterministic and keeps every item exactly once", () => {
    const split = make();
    assert.equal(fnv1a("a"), 0xe40c292c);
    assert.deepEqual(splitSet(NORTHBANK_SET, { heldOutShare: 0.3, seed: "northbank-v1" }), split);
    assert.equal(split.dev.length + split.heldOut.length, NORTHBANK_SET.length);
    assert.ok(split.heldOut.length > 0 && split.dev.length > 0);
  });

  test("paraphrases stay on one side: no group is in both sets", () => {
    const split = make();
    const heldGroups = new Set(split.heldOut.map((i) => i.group));
    assert.ok(split.dev.every((i) => !heldGroups.has(i.group)));
    assert.deepEqual(leakage(split.dev, split.heldOut), []);
  });

  test("a random per-item split leaks paraphrases, and leakage finds them", () => {
    const byItem = { dev: NORTHBANK_SET.filter((_, i) => i % 2 === 0), heldOut: NORTHBANK_SET.filter((_, i) => i % 2 === 1) };
    assert.ok(leakage(byItem.dev, byItem.heldOut).some((p) => p === "e02: shares group card-stolen with e01"));
  });

  test("near-duplicates in different groups and repeated ids are leakage too", () => {
    assert.ok(jaccard("What is the overdraft rate?", "what is the overdraft rate today") >= 0.8);
    const dev = [item({ id: "d1", question: "What is the overdraft rate?", group: "a" })];
    assert.deepEqual(leakage(dev, [item({ id: "h1", question: "what is the overdraft rate today", group: "b" })]), ["h1: near-duplicate of d1"]);
    assert.deepEqual(leakage(dev, [item({ id: "d1", question: "other", group: "c" })]), ["d1: in both sets"]);
  });

  test("bad split options are refused", () => {
    assert.throws(() => splitSet(NORTHBANK_SET, { heldOutShare: 1, seed: "s" }), RangeError);
    assert.throws(() => splitSet(NORTHBANK_SET, { heldOutShare: 0.3, seed: "" }), /seed/);
  });
});

describe("judging relevance", () => {
  test("Cohen's kappa: 1 for full agreement, 0 for chance-level agreement", () => {
    assert.equal(cohenKappa([true, false, true, false], [true, false, true, false]), 1);
    assert.equal(cohenKappa([true, true, false, false], [true, false, true, false]), 0);
    const k = cohenKappa([true, true, true, false, false, false], [true, true, false, false, false, true]);
    assert.ok(Math.abs(k - 1 / 3) < 1e-9);
    assert.throws(() => cohenKappa([true], []), /same, non-empty list/);
  });
});
