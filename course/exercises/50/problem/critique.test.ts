import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { IDK, unsupportedClaims } from "./pipeline.ts";
import { claimsOf, critique, critiqueAndRevise, type Reviser } from "./index.ts";

const EVIDENCE: Record<string, string> = {
  S1: "There is no fee for an unarranged overdraft. Payments that would take you past your limit are returned unpaid, free of charge.",
  S2: "You can pay up to 20,000 pounds into ISAs in each tax year, across all your ISAs.",
};
const QUESTION = "Am I charged if a payment would take me over my overdraft limit?";
const GROUNDED = "Payments past your limit are returned unpaid, free of charge [S1].";
const counting = (reply: (n: number) => string | Promise<string>) => {
  const calls: Parameters<Reviser>[0][] = [];
  const revise: Reviser = async (input) => (calls.push(input), reply(calls.length));
  return { calls, revise };
};

describe("the critic", () => {
  test("its findings name each failing claim with its citations and a reason", () => {
    const answer = `${GROUNDED} An unarranged overdraft costs 15 pounds a day [S1]. It is also free on Sundays. ISAs allow 20,000 pounds [S9]. Overdraft interest compounds monthly [S1].`;
    assert.deepEqual(critique(answer, EVIDENCE), [
      { claim: "An unarranged overdraft costs 15 pounds a day.", citations: ["S1"], reason: "unsupported: 15 is not in S1" },
      { claim: "It is also free on Sundays.", citations: [], reason: "uncited: the claim cites no source" },
      { claim: "ISAs allow 20,000 pounds.", citations: ["S9"], reason: "unknown citation: S9 is not a source in the prompt" },
      { claim: "Overdraft interest compounds monthly.", citations: ["S1"], reason: "unsupported: 1 of 4 content words appear in S1, below the 60% needed" },
    ]);
  });

  test("it fails the same claims as the service's own check (step 7.3's rules), and inherited labels don't count", () => {
    const answer = `${GROUNDED} An unarranged overdraft costs 15 pounds a day [S1]. It is free on Sundays. See [S7] now.`;
    assert.deepEqual(critique(answer, EVIDENCE).map((f) => f.claim), unsupportedClaims(answer, EVIDENCE));
    assert.equal(critique("There is no fee [constructor].", EVIDENCE)[0].reason, "unknown citation: [constructor] is not a source in the prompt");
    const inherited = Object.create({ S3: "There is no fee for an unarranged overdraft." }) as Record<string, string>;
    assert.match(critique("There is no fee for an unarranged overdraft [S3].", inherited)[0].reason, /unknown citation: S3/);
  });
});

describe("the critique-and-revise loop", () => {
  test("an already grounded answer passes through untouched, and the reviser is never called", async () => {
    const { calls, revise } = counting(() => "unused");
    const result = await critiqueAndRevise({ question: QUESTION, answer: GROUNDED, evidence: EVIDENCE }, revise);
    assert.deepEqual(result, { status: "passed", answer: GROUNDED, revisions: 0, findings: [] });
    assert.equal(calls.length, 0);
  });

  test("a failing answer gets one revision, with the findings; a revision that passes is returned", async () => {
    const { calls, revise } = counting(() => GROUNDED);
    const bad = "An unarranged overdraft costs 15 pounds a day [S1].";
    const result = await critiqueAndRevise({ question: QUESTION, answer: bad, evidence: EVIDENCE }, revise);
    assert.deepEqual(result, { status: "revised", answer: GROUNDED, revisions: 1, findings: [{ claim: "An unarranged overdraft costs 15 pounds a day.", citations: ["S1"], reason: "unsupported: 15 is not in S1" }] });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].findings, result.findings);
  });

  test("a revision that still fails abstains with the new findings, and is never revised again", async () => {
    const { calls, revise } = counting(() => "There is no fee for an unarranged overdraft [S1]. You also get a bonus of 50 pounds [S1].");
    const result = await critiqueAndRevise({ question: QUESTION, answer: "Overdrafts cost 15 pounds [S1].", evidence: EVIDENCE }, revise);
    assert.equal(result.status, "abstained");
    assert.deepEqual([result.answer, result.revisions, (result as { reason: string }).reason], [IDK, 1, "still-unsupported"]);
    assert.deepEqual(result.findings.map((f) => f.reason), ["unsupported: 50 is not in S1"]);
    assert.equal(calls.length, 1);
  });

  test("a reviser that throws, returns nothing usable, or an answer with no claims, abstains", async () => {
    const input = { question: QUESTION, answer: "Overdrafts cost 15 pounds [S1].", evidence: EVIDENCE };
    const thrown = await critiqueAndRevise(input, async () => {
      throw new Error("model unavailable");
    });
    assert.deepEqual([thrown.status, (thrown as { reason: string }).reason], ["abstained", "revision-failed"]);
    for (const reply of ["", "   ", 42 as unknown as string]) {
      const r = await critiqueAndRevise(input, async () => reply);
      assert.deepEqual([r.status, r.answer, (r as { reason: string }).reason], ["abstained", IDK, "revision-failed"]);
    }
    const { calls, revise } = counting(() => GROUNDED);
    const empty = await critiqueAndRevise({ ...input, answer: " " }, revise);
    assert.deepEqual([empty.status, empty.revisions, (empty as { reason: string }).reason, calls.length], ["abstained", 0, "no-claims", 0]);
  });

  test("property: over many random answers and revisers, at most one revision, and nothing uncited or unsupported comes out", async () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = <T>(xs: T[]) => xs[Math.floor(random() * xs.length)];
    const sentences = [
      "There is no fee for an unarranged overdraft [S1].",
      "Payments past your limit are returned unpaid [S1].",
      "You can pay up to 20,000 pounds into ISAs each tax year [S2].",
      "An overdraft costs 15 pounds a day [S1].",
      "ISAs allow 25,000 pounds a year [S2].",
      "Overdrafts are always free on Sundays.",
      "Call us for details [S9].",
      "Interest compounds monthly [S2].",
    ];
    const text = () => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(sentences)).join(" ");
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const answer = text();
      const { calls, revise } = counting(() => (random() < 0.15 ? "" : text()));
      const result = await critiqueAndRevise({ question: QUESTION, answer, evidence: EVIDENCE }, revise);
      assert.ok(calls.length <= 1 && result.revisions === calls.length, "never more than one revision");
      seen.add(result.status);
      if (result.status === "abstained") {
        assert.equal(result.answer, IDK);
        continue;
      }
      assert.ok(claimsOf(result.answer).every((c) => c.citations.length > 0), `uncited claim in: ${result.answer}`);
      assert.deepEqual(unsupportedClaims(result.answer, EVIDENCE), [], `unsupported claim in: ${result.answer}`);
      if (result.status === "passed") assert.equal(result.answer, answer, "a passing answer is returned untouched");
    }
    assert.deepEqual([...seen].sort(), ["abstained", "passed", "revised"], "the run exercises every outcome");
  });

  test("a bracketed token that isn't an [S<n>] label fails closed as an unknown citation", async () => {
    for (const token of ["[constructor]", "[s1]", "[S 1]", "[S1, S2]", "[__proto__]"]) {
      const answer = `There is no fee for an unarranged overdraft ${token} [S1].`;
      assert.deepEqual(critique(answer, EVIDENCE).map((f) => f.reason), [`unknown citation: ${token} is not a source in the prompt`]);
      const result = await critiqueAndRevise({ question: QUESTION, answer: GROUNDED.replace("[S1]", `${token} [S1]`), evidence: EVIDENCE }, async () => answer);
      assert.deepEqual([result.status, (result as { reason: string }).reason], ["abstained", "still-unsupported"]);
    }
  });

  test("a reviser that misses the time limit is aborted, abstains, and its late answer is ignored", async () => {
    let aborted = false;
    let late = false;
    const slow: Reviser = (_input, signal) => {
      signal.addEventListener("abort", () => (aborted = true));
      return new Promise((resolve) => setTimeout(() => ((late = true), resolve(GROUNDED)), 60));
    };
    const result = await critiqueAndRevise({ question: QUESTION, answer: "Overdrafts cost 15 pounds [S1].", evidence: EVIDENCE }, slow, { timeoutMs: 20 });
    assert.deepEqual([result.status, result.answer, result.revisions, (result as { reason: string }).reason], ["abstained", IDK, 1, "revision-timeout"]);
    assert.ok(aborted, "the reviser's signal is aborted");
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(late, "the late answer arrived, and changed nothing");
    const rejectsLate: Reviser = () => new Promise((_, reject) => setTimeout(() => reject(new Error("late")), 30));
    assert.equal((await critiqueAndRevise({ question: QUESTION, answer: "Overdrafts cost 15 pounds [S1].", evidence: EVIDENCE }, rejectsLate, { timeoutMs: 10 })).status, "abstained");
    await new Promise((r) => setTimeout(r, 40));
    await assert.rejects(critiqueAndRevise({ question: QUESTION, answer: GROUNDED, evidence: EVIDENCE }, slow, { timeoutMs: 0 }), RangeError);
  });

  test("known limit: unsupported words inside a mostly supported sentence pass the overlap rule", async () => {
    const sneaky = "There is no fee for an unarranged overdraft, payments returned unpaid, plus a free car [S1].";
    const result = await critiqueAndRevise({ question: QUESTION, answer: "Overdrafts cost 15 pounds [S1].", evidence: EVIDENCE }, async () => sneaky);
    // Documented, not desired: the critic is a heuristic, so this revision comes back although S1 says nothing about a car.
    assert.deepEqual([result.status, result.answer], ["revised", sneaky]);
    assert.deepEqual(critique(sneaky, EVIDENCE), []);
  });
});
