import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { DEFAULT_POLICY, IDK, abstention, abstentionMetrics, answerOrAbstain, isModelAbstention, shouldAbstain, type Hit, type Model } from "./index.ts";

const hit = (rerankerScore: number | null, id = "overdraft-fees#1"): Hit => ({ id, sourceUri: `u/${id}`, chunk: "There is no fee for an unarranged overdraft.", rerankerScore });
const counting = (reply: string) => {
  const calls: string[] = [];
  const model: Model = async (prompt) => {
    calls.push(prompt);
    return reply;
  };
  return { model, calls };
};

describe("deciding before the model", () => {
  test("no results means abstain", () => {
    assert.equal(shouldAbstain([]), "no-results");
  });

  test("a weak top hit means abstain; the threshold is on the reranker's 0–4 scale", () => {
    assert.equal(DEFAULT_POLICY.minRerankerScore, 2);
    assert.equal(shouldAbstain([hit(1.2), hit(3.5, "isa#0")]), "low-relevance", "only the top hit decides: the order is the reranker's");
    assert.equal(shouldAbstain([hit(2)]), null);
    assert.equal(shouldAbstain([hit(2.5)], { minRerankerScore: 3 }), "low-relevance");
  });

  test("without reranker scores the policy cannot judge relevance, so it refuses to guess", () => {
    assert.throws(() => shouldAbstain([hit(null)]), /semantic ranker/);
    assert.throws(() => shouldAbstain([hit(3)], { minRerankerScore: 5 }), RangeError);
  });
});

describe("the abstention result", () => {
  test("is one fixed sentence, no citations, and a reason", () => {
    assert.deepEqual(abstention("no-results"), { answer: IDK, citations: [], abstained: true, reason: "no-results" });
  });

  test("the model's own abstention is recognised, with small variations", () => {
    assert.ok(isModelAbstention(IDK));
    assert.ok(isModelAbstention("  I don’t know based on Northbank's approved answers. "));
    assert.ok(!isModelAbstention("I don't know the exact rate, but it is probably about 40%."), "a hedge followed by a guess is an answer");
  });
});

describe("answer or abstain", () => {
  test("no results: the model is never called", async () => {
    const { model, calls } = counting("An overdraft costs nothing.");
    assert.deepEqual(await answerOrAbstain("Can I open a joint account?", [], model), abstention("no-results"));
    assert.equal(calls.length, 0);
  });

  test("weak evidence: the model is never called", async () => {
    const { model, calls } = counting("anything");
    assert.equal((await answerOrAbstain("q", [hit(0.8)], model)).abstained, true);
    assert.equal(calls.length, 0);
  });

  test("good evidence: the model is called once, and its own I don't know is respected", async () => {
    const answering = counting("There is no fee [S1].");
    assert.deepEqual(await answerOrAbstain("Is there a fee?", [hit(3.4)], answering.model), { answer: "There is no fee [S1].", abstained: false });
    assert.equal(answering.calls.length, 1);
    assert.match(answering.calls[0], /\[S1\] There is no fee/);
    const declining = counting(IDK);
    assert.deepEqual(await answerOrAbstain("Is there a fee?", [hit(3.4)], declining.model), abstention("model-abstained"));
  });
});

describe("measuring abstention", () => {
  test("recall, precision and over-refusal from labelled outcomes", () => {
    const m = abstentionMetrics([
      { answerable: false, abstained: true },
      { answerable: false, abstained: false },
      { answerable: true, abstained: true },
      { answerable: true, abstained: false },
      { answerable: true, abstained: false },
      { answerable: true, abstained: false },
    ]);
    assert.deepEqual(m, { abstentionRecall: 0.5, abstentionPrecision: 0.5, overRefusal: 0.25 });
  });

  test("a system that always abstains has perfect recall and is useless: over-refusal shows it", () => {
    const m = abstentionMetrics([{ answerable: false, abstained: true }, { answerable: true, abstained: true }]);
    assert.deepEqual(m, { abstentionRecall: 1, abstentionPrecision: 0.5, overRefusal: 1 });
  });
});
