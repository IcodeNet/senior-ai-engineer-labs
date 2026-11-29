import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { dcg, evaluateRun, ndcgAtK, precisionAtK, recallAtK, reciprocalRank, topK } from "./index.ts";

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
// The hand-worked example in the lesson: five results, three labelled documents, one of them (x) never retrieved.
const RUN = ["a", "b", "c", "d", "e"];
const GRADES = { a: 3, c: 2, x: 1 };

describe("Precision@k and Recall@k", () => {
  test("the hand-worked example: P@5 = 2/5 and R@5 = 2/3", () => {
    close(precisionAtK(RUN, GRADES, 5), 2 / 5);
    close(recallAtK(RUN, GRADES, 5), 2 / 3);
    close(precisionAtK(RUN, ["a", "c", "x"], 5), 2 / 5);
  });

  test("precision divides by k, so a short list is not rewarded", () => {
    close(precisionAtK(["a"], GRADES, 5), 1 / 5);
    close(precisionAtK(RUN, GRADES, 1), 1);
  });

  test("recall needs every relevant document labelled; without labels it cannot be computed", () => {
    assert.throws(() => recallAtK(RUN, {}, 5), /labelled ground truth/);
    assert.throws(() => recallAtK(RUN, { a: 0 }, 5), /labelled ground truth/);
    close(recallAtK(RUN, { a: 3, c: 2, x: 1, y: 1 }, 5), 2 / 4);
  });

  test("a repeated document counts once, and k must be a positive integer", () => {
    assert.deepEqual(topK(["a", "a", "b"], 2), ["a", "b"]);
    close(precisionAtK(["a", "a", "a", "a", "a"], GRADES, 5), 1 / 5);
    assert.throws(() => precisionAtK(RUN, GRADES, 0), RangeError);
  });
});

describe("reciprocal rank", () => {
  test("is 1 / the rank of the first relevant result within k", () => {
    close(reciprocalRank(RUN, GRADES, 5), 1);
    close(reciprocalRank(["b", "d", "c"], GRADES, 5), 1 / 3);
    assert.equal(reciprocalRank(["b", "d", "c"], GRADES, 2), 0);
  });
});

describe("NDCG with graded relevance", () => {
  test("DCG uses gain 2^g − 1 and a log2 discount", () => {
    close(dcg([3, 0, 2], 3), 7 + 0 + 3 / 2);
    close(dcg([3, 0, 2], 1), 7);
    assert.throws(() => dcg([-1], 1), RangeError);
  });

  test("the hand-worked example: NDCG@5 = 8.5 / (7 + 3/log2 3 + 1/2)", () => {
    close(ndcgAtK(RUN, GRADES, 5), 8.5 / (7 + 3 / Math.log2(3) + 0.5));
    assert.ok(ndcgAtK(RUN, GRADES, 5) > 0.9 && ndcgAtK(RUN, GRADES, 5) < 0.91);
  });

  test("the ideal order scores 1, and swapping the best answer down costs more than swapping lesser ones", () => {
    close(ndcgAtK(["a", "c", "x"], GRADES, 5), 1);
    assert.ok(ndcgAtK(["c", "a", "x"], GRADES, 5) < ndcgAtK(["a", "x", "c"], GRADES, 5));
  });

  test("the ideal DCG sorts the grades, whatever order the labels are written in", () => {
    const unordered = { x: 1, c: 2, a: 3 };
    close(ndcgAtK(["a", "c", "x"], unordered, 5), 1);
    close(ndcgAtK(["a", "x"], { x: 1, a: 3 }, 2), 1);
    close(ndcgAtK(RUN, unordered, 5), ndcgAtK(RUN, GRADES, 5));
  });

  test("grades distinguish what binary metrics cannot", () => {
    const best = ["a", "b"];
    const partial = ["x", "b"];
    close(precisionAtK(best, GRADES, 2), precisionAtK(partial, GRADES, 2));
    assert.ok(ndcgAtK(best, GRADES, 2) > ndcgAtK(partial, GRADES, 2));
    assert.throws(() => ndcgAtK(RUN, { a: 0 }, 5), /grade above 0/);
  });
});

describe("evaluating a run", () => {
  test("per-question metrics and their means", () => {
    const result = evaluateRun([{ id: "q1", grades: GRADES }, { id: "q2", grades: { z: 2 } }], { q1: RUN, q2: ["b", "z"] }, 5);
    close(result.perQuestion.q2.mrr, 1 / 2);
    close(result.perQuestion.q2.recall, 1);
    close(result.mean.mrr, (1 + 0.5) / 2);
    close(result.mean.precision, (2 / 5 + 1 / 5) / 2);
  });

  test("a question with no relevant hit counts as 0 in the mean, it is not skipped", () => {
    const result = evaluateRun([{ id: "q1", grades: GRADES }, { id: "q2", grades: { z: 2 } }], { q1: RUN, q2: ["b", "d"] }, 5);
    assert.equal(result.perQuestion.q2.mrr, 0);
    close(result.mean.mrr, 0.5);
    close(result.mean.recall, (2 / 3 + 0) / 2);
  });

  test("a missing result or an empty set is an error, not a zero", () => {
    assert.throws(() => evaluateRun([{ id: "q1", grades: GRADES }], {}), /no result for q1/);
    assert.throws(() => evaluateRun([], {}), /no questions/);
  });
});
