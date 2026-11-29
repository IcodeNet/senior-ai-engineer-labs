import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { AnswerSchema, RESPONSE_FORMAT, checkAgainstEvidence, numbersIn, parseModelAnswer, unsupportedNumbers } from "./index.ts";

const EVIDENCE = {
  S1: "There is no fee for an unarranged overdraft. Payments past your limit are returned unpaid, free of charge.",
  S2: "An arranged overdraft costs 39.9% EAR variable.",
};
const good = { answer: "An arranged overdraft costs 39.9% EAR variable [S2].", citations: ["S2"], abstained: false };
const ok = (raw: unknown) => {
  const parsed = parseModelAnswer(JSON.stringify(raw));
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return parsed.value;
};

describe("zod validates structure", () => {
  test("a well-formed answer parses", () => {
    assert.deepEqual(ok(good), good);
    assert.deepEqual(ok({ answer: "I don't know based on Northbank's approved answers.", citations: [], abstained: true }).citations, []);
  });

  test("malformed output is reported, never thrown", () => {
    assert.deepEqual(parseModelAnswer("Sure! Here is the answer: ..."), { ok: false, errors: ["not valid JSON"] });
    const missing = parseModelAnswer(JSON.stringify({ answer: "x" }));
    assert.equal(missing.ok, false);
    assert.ok(!missing.ok && missing.errors.some((e) => e.startsWith("citations")));
  });

  test("extra fields, bad labels, empty text and too many citations are refused", () => {
    for (const bad of [
      { ...good, confidence: 0.99 },
      { ...good, citations: ["source 2"] },
      { ...good, answer: "   " },
      { ...good, citations: ["S1", "S2", "S3", "S4", "S5", "S6"] },
    ])
      assert.equal(AnswerSchema.safeParse(bad).success, false, JSON.stringify(bad));
  });

  test("cross-field rules: an answer cites something, an abstention cites nothing", () => {
    assert.deepEqual(parseModelAnswer(JSON.stringify({ ...good, citations: [] })), { ok: false, errors: ["citations: an answer needs at least one citation"] });
    assert.deepEqual(parseModelAnswer(JSON.stringify({ answer: "I don't know.", citations: ["S1"], abstained: true })), { ok: false, errors: ["citations: an abstention cites nothing"] });
  });

  test("the structured-outputs format mirrors the shape, strictly", () => {
    assert.equal(RESPONSE_FORMAT.type, "json_schema");
    assert.equal(RESPONSE_FORMAT.json_schema.strict, true);
    assert.deepEqual(RESPONSE_FORMAT.json_schema.schema.required, ["answer", "citations", "abstained"]);
    assert.equal(RESPONSE_FORMAT.json_schema.schema.additionalProperties, false);
  });
});

describe("but not truth", () => {
  test("a schema-valid answer can cite a source the prompt never had", () => {
    const invented = ok({ answer: "There is no fee [S1][S4].", citations: ["S1", "S4"], abstained: false });
    assert.deepEqual(checkAgainstEvidence(invented, ["S1", "S2"]), ["cites S4, which was not in the prompt"]);
    const unlisted = ok({ answer: "No fee [S1]. Rate 39.9% [S2].", citations: ["S1"], abstained: false });
    assert.deepEqual(checkAgainstEvidence(unlisted, ["S1", "S2"]), ["the text cites S2 but citations does not list it"]);
    assert.deepEqual(checkAgainstEvidence(good, ["S1", "S2"]), []);
  });

  test("a schema-valid, correctly cited answer can still state the wrong number", () => {
    assert.deepEqual(numbersIn("20,000 pounds at 39.9%"), ["20000", "39.9%"]);
    const wrong = ok({ answer: "An arranged overdraft costs 29.9% EAR variable [S2].", citations: ["S2"], abstained: false });
    assert.deepEqual(checkAgainstEvidence(wrong, ["S1", "S2"]), [], "structure and citations are fine");
    assert.deepEqual(unsupportedNumbers(wrong, EVIDENCE), ["29.9%"]);
    assert.deepEqual(unsupportedNumbers(good, EVIDENCE), []);
  });

  test("a number is supported only by a source the answer cites", () => {
    const miscited = ok({ answer: "An arranged overdraft costs 39.9% EAR variable [S1].", citations: ["S1"], abstained: false });
    assert.deepEqual(unsupportedNumbers(miscited, EVIDENCE), ["39.9%"]);
  });
});
