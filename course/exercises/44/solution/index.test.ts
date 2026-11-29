import { describe, test } from "vitest";
import assert from "node:assert/strict";
import {
  PASS_THRESHOLD,
  bootstrapMeanCI,
  checkClaim,
  citationFidelity,
  judge,
  judgePrompt,
  mulberry32,
  numbersIn,
  pairwise,
  parseScore,
  splitClaims,
  verbosityProbe,
  type Model,
} from "./index.ts";

const PASSAGES = [
  { id: "E1", text: "There is no fee for an unarranged overdraft. Payments that would take you past your limit are returned unpaid, free of charge." },
  { id: "E2", text: "You can pay up to 20,000 pounds into ISAs in each tax year, across all your ISAs." },
];

describe("claims and citations", () => {
  test("an answer splits into sentence claims with their citations", () => {
    assert.deepEqual(splitClaims("No fee is charged [E1]. The ISA limit is 20,000 pounds [E2][E2]. Thanks!"), [
      { text: "No fee is charged.", citations: ["E1"] },
      { text: "The ISA limit is 20,000 pounds.", citations: ["E2"] },
      { text: "Thanks!", citations: [] },
    ]);
    assert.deepEqual(numbersIn("39.9% EAR and 20,000 pounds, 5 times"), ["39.9%", "20000", "5"]);
  });

  test("a claim is supported only by the passages it cites", () => {
    const claim = { text: "Payments past your limit are returned unpaid, free of charge.", citations: ["E1"] };
    assert.equal(checkClaim(claim, PASSAGES), "supported");
    assert.equal(checkClaim({ ...claim, citations: ["E2"] }, PASSAGES), "unsupported");
    assert.equal(checkClaim({ ...claim, citations: [] }, PASSAGES), "uncited");
    assert.equal(checkClaim({ ...claim, citations: ["E9"] }, PASSAGES), "unknown-citation");
  });

  test("a changed number is unsupported even when the words match", () => {
    assert.equal(checkClaim({ text: "You can pay up to 20,000 pounds into ISAs each tax year.", citations: ["E2"] }, PASSAGES), "supported");
    assert.equal(checkClaim({ text: "You can pay up to 25,000 pounds into ISAs each tax year.", citations: ["E2"] }, PASSAGES), "unsupported");
  });
});

describe("relevant is not grounded, and grounded is not relevant", () => {
  test("relevant but ungrounded: it answers the question with a claim no passage supports", () => {
    const result = citationFidelity("An unarranged overdraft costs 15 pounds a day [E1].", PASSAGES);
    assert.equal(result.claims[0].status, "unsupported");
    assert.equal(result.grounded, false);
  });

  test("grounded but off-topic: every claim is supported, yet it does not answer an overdraft question", () => {
    const result = citationFidelity("You can pay up to 20,000 pounds into ISAs in each tax year [E2].", PASSAGES);
    assert.equal(result.fidelity, 1);
    assert.equal(result.grounded, true, "fidelity alone cannot see the mismatch with the query: relevance needs its own check");
  });

  test("fidelity is the supported share of claims; an empty answer scores 0", () => {
    const result = citationFidelity("There is no fee for an unarranged overdraft [E1]. It is also free on Sundays.", PASSAGES);
    assert.deepEqual(result.claims.map((c) => c.status), ["supported", "uncited"]);
    assert.equal(result.fidelity, 0.5);
    assert.deepEqual(citationFidelity("", PASSAGES), { claims: [], fidelity: 0, grounded: false });
  });
});

describe("the judge harness", () => {
  // A fake judge for relevance: it scores by word overlap between QUERY and RESPONSE, deterministically.
  const overlapJudge: Model = async (prompt) => {
    const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(prompt)?.[1].toLowerCase().split(/\W+/).filter((w) => w.length > 3) ?? [];
    const query = new Set(field("QUERY"));
    const hits = field("RESPONSE").filter((w) => query.has(w)).length;
    return JSON.stringify({ score: Math.min(5, 1 + hits), reason: "overlap" });
  };

  test("each metric has its own rubric; groundedness needs the context", () => {
    const prompt = judgePrompt("groundedness", { query: "q", response: "r", context: "c" });
    assert.match(prompt, /supported by the CONTEXT/);
    assert.match(prompt, /longer response does not score higher/);
    assert.ok(!judgePrompt("relevance", { query: "q", response: "r" }).includes("CONTEXT:"));
    assert.throws(() => judgePrompt("groundedness", { query: "q", response: "r" }), /needs the context/);
  });

  test("scores must be integers from 1 to 5 in JSON; anything else is an error", () => {
    assert.equal(parseScore('Sure! {"score": 4, "reason": "ok"}'), 4);
    for (const bad of ["4", '{"score": 4.5}', '{"score": 9}', "{not json}", '{"rating": 3}']) assert.throws(() => parseScore(bad), /unparseable/, bad);
  });

  test("a judge result passes at the threshold of 3", async () => {
    assert.equal(PASS_THRESHOLD, 3);
    assert.deepEqual(await judge(overlapJudge, "relevance", { query: "overdraft limit payment fee", response: "Payments past the overdraft limit carry no fee." }), { score: 3, pass: true });
    assert.deepEqual(await judge(overlapJudge, "relevance", { query: "overdraft limit fee", response: "ISAs have an allowance." }), { score: 1, pass: false });
  });

  test("position bias: a judge that always prefers the first answer produces a tie, not a winner", async () => {
    const firstLover: Model = async () => "FIRST";
    assert.equal(await pairwise(firstLover, "q", "a", "b"), "tie");
    const fair: Model = async (prompt) => (/FIRST: good/.test(prompt) ? "FIRST" : "SECOND");
    assert.equal(await pairwise(fair, "q", "good", "bad"), "A");
    assert.equal(await pairwise(fair, "q", "bad", "good"), "B");
    await assert.rejects(pairwise(async () => "maybe", "q", "a", "b"), /unparseable pairwise/);
  });

  test("verbosity bias: padding a response with irrelevant text must not raise its score", async () => {
    const lengthLover: Model = async (prompt) => JSON.stringify({ score: Math.min(5, 1 + Math.floor((/^RESPONSE: (.*)$/m.exec(prompt)?.[1].length ?? 0) / 40)) });
    const input = { query: "Is there an unarranged overdraft fee?", response: "No, there is no fee." };
    const padding = "Northbank values every customer and is committed to excellent service across all of its products.";
    assert.equal((await verbosityProbe(lengthLover, "relevance", input, padding)).biased, true);
    const steady: Model = async () => JSON.stringify({ score: 4 });
    assert.deepEqual(await verbosityProbe(steady, "relevance", input, padding), { plain: 4, padded: 4, biased: false });
  });
});

describe("how sure is the score?", () => {
  test("the generator is seeded and reproducible", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  });

  test("the bootstrap interval contains the mean and narrows as the set grows", () => {
    const small = [1, 0, 1, 1, 0, 1, 1, 1, 0, 1];
    const large = Array.from({ length: 10 }, () => small).flat();
    const s = bootstrapMeanCI(small, { seed: 7 });
    const l = bootstrapMeanCI(large, { seed: 7 });
    assert.equal(s.mean, 0.7);
    assert.ok(s.low <= 0.7 && s.high >= 0.7);
    assert.ok(l.high - l.low < s.high - s.low);
    assert.deepEqual(bootstrapMeanCI(small, { seed: 7 }), s, "same seed, same interval");
    assert.ok(s.high - s.low > 0.3, "ten questions give a wide interval");
  });

  test("the interval is a pair of percentiles, not the extremes of the resampled means", () => {
    const values = Array.from({ length: 20 }, (_, i) => i % 2);
    const wide = bootstrapMeanCI(values, { seed: 7 });
    const narrow = bootstrapMeanCI(values, { seed: 7, confidence: 0.5 });
    assert.ok(wide.low >= 0.25 && wide.high <= 0.75, `95% interval ${wide.low}..${wide.high} looks like min/max`);
    assert.ok(narrow.high - narrow.low < wide.high - wide.low, "a lower confidence gives a narrower interval");
  });

  test("too few values or bad options are refused", () => {
    assert.throws(() => bootstrapMeanCI([1]), /at least two/);
    assert.throws(() => bootstrapMeanCI([1, 0], { iterations: 10 }), RangeError);
    assert.throws(() => bootstrapMeanCI([1, 0], { confidence: 1 }), RangeError);
  });
});
