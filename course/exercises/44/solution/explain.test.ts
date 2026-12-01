import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { checkClaim, citationFidelity, explainAnswer, explainClaim } from "./index.ts";

const PASSAGES = [
  { id: "E1", text: "There is no fee for an unarranged overdraft. Payments that would take you past your limit are returned unpaid, free of charge." },
  { id: "E2", text: "You can pay up to 20,000 pounds into ISAs in each tax year, across all your ISAs." },
];

describe("the per-claim explanation report", () => {
  test("a supported claim names its supporting passage, the matched numbers and the word overlap", () => {
    const e = explainClaim({ text: "You can pay up to 20,000 pounds into ISAs each tax year.", citations: ["E2"] }, PASSAGES);
    assert.equal(e.status, "supported");
    assert.deepEqual(e.supportingPassages, ["E2"]);
    assert.deepEqual(e.numbers, { matched: ["20000"], missing: [] });
    assert.deepEqual(e.words.missing, []);
    assert.equal(e.words.overlap, 1);
    assert.equal(e.reason, "supported by E2: every number matches (20000), and 7 of 7 content words appear (100%, 60% needed)");
  });

  test("a changed number fails, and the reason says which number is missing from which passage", () => {
    const e = explainClaim({ text: "You can pay up to 25,000 pounds into ISAs each tax year.", citations: ["E2"] }, PASSAGES);
    assert.equal(e.status, "unsupported");
    assert.deepEqual(e.supportingPassages, []);
    assert.deepEqual(e.numbers, { matched: [], missing: ["25000"] });
    assert.equal(e.reason, "unsupported: 25000 is not in the cited passage E2");
  });

  test("too little word overlap fails, with the counts, the threshold and the missing words", () => {
    const e = explainClaim({ text: "Overdraft interest compounds monthly.", citations: ["E1"] }, PASSAGES);
    assert.equal(e.status, "unsupported");
    assert.deepEqual(e.words.matched, ["overdraft"]);
    assert.deepEqual(e.words.missing, ["interest", "compounds", "monthly"]);
    assert.equal(e.reason, "unsupported: 1 of 4 content words appear in the cited passage E1 (25%), below the 60% needed; missing: interest, compounds, monthly");
  });

  test("an uncited claim or an unknown citation has no supporting passage and says why", () => {
    const uncited = explainClaim({ text: "It is also free on Sundays.", citations: [] }, PASSAGES);
    assert.deepEqual([uncited.status, uncited.supportingPassages, uncited.reason], ["uncited", [], "uncited: the claim cites no passage, so nothing can support it"]);
    const unknown = explainClaim({ text: "There is no fee for an unarranged overdraft.", citations: ["E1", "E9"] }, PASSAGES);
    assert.equal(unknown.status, "unknown-citation");
    assert.deepEqual(unknown.supportingPassages, []);
    assert.deepEqual(unknown.words.matched, [], "a claim with a fabricated citation gets no credit from its other citations");
    assert.equal(unknown.reason, "unknown citation: E9 is not a passage the prompt contained (E1, E2)");
  });

  test("with several citations, only the passages that share evidence with the claim support it", () => {
    const e = explainClaim({ text: "There is no fee for an unarranged overdraft.", citations: ["E1", "E2"] }, PASSAGES);
    assert.equal(e.status, "supported");
    assert.deepEqual(e.supportingPassages, ["E1"]);
    assert.match(e.reason, /^supported by E1: no numbers to check, and 4 of 4 content words appear \(100%, 60% needed\)$/);
  });

  test("the report agrees with checkClaim and citationFidelity, claim by claim, and is the same on every run", () => {
    const answer = "There is no fee for an unarranged overdraft [E1]. An unarranged overdraft costs 15 pounds a day [E1]. ISAs allow 20,000 pounds [E2]. It is free on Sundays. See [E7] for more.";
    for (const minOverlap of [0.3, 0.6, 0.9]) {
      const report = explainAnswer(answer, PASSAGES, minOverlap);
      const scored = citationFidelity(answer, PASSAGES, minOverlap);
      assert.deepEqual(report.claims.map((c) => c.status), scored.claims.map((c) => c.status));
      assert.deepEqual([report.fidelity, report.grounded], [scored.fidelity, scored.grounded]);
      for (const c of report.claims) assert.equal(c.status, checkClaim(c, PASSAGES, minOverlap));
      assert.deepEqual(explainAnswer(answer, PASSAGES, minOverlap), report);
    }
    assert.deepEqual(explainAnswer("", PASSAGES), { claims: [], fidelity: 0, grounded: false });
  });

  test("a claim with nothing to check says so, with no supporting passage and full overlap", () => {
    const e = explainClaim({ text: "It is.", citations: ["E1"] }, PASSAGES);
    assert.equal(e.status, checkClaim({ text: "It is.", citations: ["E1"] }, PASSAGES));
    assert.equal(e.status, "supported");
    assert.deepEqual(e.supportingPassages, []);
    assert.equal(e.words.overlap, 1);
    assert.equal(e.reason, "supported: no numbers or content words to check against E1");
    const empty = explainClaim({ text: "It is.", citations: ["E0"] }, [{ id: "E0", text: "" }]);
    assert.deepEqual([empty.status, empty.words.overlap, empty.reason], ["supported", 1, "supported: no numbers or content words to check against E0"]);
    assert.deepEqual(explainAnswer("It is [E1].", PASSAGES).claims[0].reason, e.reason);
  });

  test("with minOverlap 0, a claim that shares nothing is supported, and the reason says there is no shared evidence", () => {
    const claim = { text: "Bananas fly south.", citations: ["E2"] };
    const e = explainClaim(claim, PASSAGES, 0);
    assert.equal(e.status, checkClaim(claim, PASSAGES, 0));
    assert.deepEqual([e.status, e.supportingPassages, e.words.overlap], ["supported", [], 0]);
    assert.equal(e.reason, "supported with no shared evidence: 0 of 3 content words appear in the cited passage E2, and the threshold is 0%");
    const empty = explainClaim(claim, [{ id: "E2", text: "" }], 0);
    assert.deepEqual([empty.status, empty.supportingPassages, empty.words.overlap], ["supported", [], 0]);
  });

  test("percents don't hide the gap to the threshold, and a threshold outside 0 to 1 is refused", () => {
    const words = Array.from({ length: 42 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
    const passage = { id: "E1", text: words.slice(0, 25).join(" ") };
    const e = explainClaim({ text: `${words.join(" ")}.`, citations: ["E1"] }, [passage], 0.6);
    assert.equal(e.status, "unsupported");
    assert.match(e.reason, /^unsupported: 25 of 42 content words appear in the cited passage E1 \(59\.5%\), below the 60% needed; missing: /);
    const claim = { text: "Payments past your limit are returned unpaid, free of charge.", citations: ["E1"] };
    assert.throws(() => explainClaim(claim, PASSAGES, 1.5), RangeError);
    assert.throws(() => explainClaim(claim, PASSAGES, -0.1), RangeError);
    assert.throws(() => explainAnswer("x [E1].", PASSAGES, Number.NaN), RangeError);
    assert.equal(explainClaim(claim, PASSAGES, 1).status, checkClaim(claim, PASSAGES, 1));
  });
});
