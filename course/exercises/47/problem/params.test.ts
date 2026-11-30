import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { GPT_5_MINI, PARAMETER_TABLE, chatRequestFields, chooseParams, fitsTpmBudget, maxOutputForBudget, validateParams, type Deployment, type ModelProfile } from "./index.ts";

const STANDARD: ModelProfile = { name: "standard-chat", reasoning: false, efforts: [], maxOutputTokens: 16_384, contextWindow: 128_000 };
const NO_MINIMAL: ModelProfile = { ...GPT_5_MINI, name: "reasoning-no-minimal", efforts: ["none", "low", "medium", "high"] };
/** The course deployment: capacity 10 on GlobalStandard, so 10,000 TPM and 10 RPM. */
const COURSE: Deployment = { model: GPT_5_MINI, tpm: 10_000, rpm: 10 };

describe("the parameter choice table", () => {
  test("every task has a reasoning setting and a standard setting that are valid for their model", () => {
    for (const task of ["answer", "rewrite", "judge"] as const) {
      assert.ok(PARAMETER_TABLE[task].why.length > 0);
      assert.deepEqual(validateParams(chooseParams(task, GPT_5_MINI), GPT_5_MINI), [], task);
      assert.deepEqual(validateParams(chooseParams(task, STANDARD), STANDARD), [], task);
    }
  });

  test("a reasoning model gets an effort and no temperature; a standard model gets a temperature and no effort", () => {
    assert.deepEqual(chooseParams("answer", GPT_5_MINI), { reasoningEffort: "low", maxOutputTokens: 2000 });
    assert.deepEqual(chooseParams("rewrite", GPT_5_MINI), { reasoningEffort: "minimal", maxOutputTokens: 300 });
    assert.deepEqual(chooseParams("judge", STANDARD), { temperature: 0, maxOutputTokens: 400 });
  });

  test("an effort the model doesn't accept moves up to the next one it does, never down", () => {
    assert.equal(chooseParams("rewrite", NO_MINIMAL).reasoningEffort, "low");
    assert.throws(() => chooseParams("judge", { ...GPT_5_MINI, efforts: ["minimal", "low"] }), /no reasoning effort at or above medium/);
    assert.throws(() => chooseParams("summarise" as never, GPT_5_MINI), /unknown task/);
  });

  test("the output cap never exceeds the model's limit", () => {
    assert.equal(chooseParams("judge", { ...GPT_5_MINI, maxOutputTokens: 1000 }).maxOutputTokens, 1000);
  });
});

describe("rejecting invalid combinations", () => {
  test("temperature on a reasoning model is rejected", () => {
    assert.deepEqual(validateParams({ temperature: 0.2, maxOutputTokens: 500 }, GPT_5_MINI), ["gpt-5-mini is a reasoning model and does not accept temperature"]);
  });

  test("reasoning effort on a standard model, or an effort the model doesn't accept, is rejected", () => {
    assert.match(validateParams({ reasoningEffort: "low", maxOutputTokens: 500 }, STANDARD).join(), /not a reasoning model/);
    assert.match(validateParams({ reasoningEffort: "none", maxOutputTokens: 500 }, GPT_5_MINI).join(), /does not accept reasoning effort none/);
  });

  test("bad caps and temperatures are rejected, and every problem is reported at once", () => {
    assert.match(validateParams({ temperature: 2.5, maxOutputTokens: 500 }, STANDARD).join(), /between 0 and 2/);
    assert.match(validateParams({ maxOutputTokens: 0 }, STANDARD).join(), /positive integer/);
    assert.match(validateParams({ maxOutputTokens: 20_000 }, STANDARD).join(), /output limit of 16384/);
    assert.equal(validateParams({ temperature: 1, reasoningEffort: "none", maxOutputTokens: 1.5 }, GPT_5_MINI).length, 3);
  });

  test("Chat Completions fields: max_completion_tokens for reasoning models, max_tokens only for standard ones", () => {
    assert.deepEqual(chatRequestFields(chooseParams("answer", GPT_5_MINI), GPT_5_MINI), { max_completion_tokens: 2000, reasoning_effort: "low" });
    assert.deepEqual(chatRequestFields(chooseParams("answer", STANDARD), STANDARD), { max_tokens: 600, temperature: 0.2 });
    assert.throws(() => chatRequestFields({ temperature: 0, maxOutputTokens: 100 }, GPT_5_MINI), /does not accept temperature/);
  });
});

describe("fitting the TPM budget", () => {
  test("TPM charges the prompt plus the whole output cap, times requests per minute", () => {
    assert.deepEqual(fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: 2000, requestsPerMinute: 2 }, COURSE), { fits: true, chargedTpm: 7000, reasons: [] });
  });

  test("an output cap that pushes the charge past TPM does not fit, even when typical replies are short", () => {
    const result = fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: 4000, requestsPerMinute: 2 }, COURSE);
    assert.equal(result.fits, false);
    assert.equal(result.chargedTpm, 11_000);
    assert.match(result.reasons.join(), /exceeds the deployment's 10000 TPM/);
  });

  test("a charge of exactly TPM fits, and one token more does not", () => {
    assert.deepEqual(fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: 3500, requestsPerMinute: 2 }, COURSE), { fits: true, chargedTpm: 10_000, reasons: [] });
    const over = fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: 3501, requestsPerMinute: 2 }, COURSE);
    assert.deepEqual([over.fits, over.chargedTpm], [false, 10_002]);
  });

  test("RPM and the context window are limits too, and nonsense plans are rejected", () => {
    assert.match(fitsTpmBudget({ promptTokens: 100, maxOutputTokens: 100, requestsPerMinute: 11 }, COURSE).reasons.join(), /11 requests per minute exceeds the deployment's 10 RPM/);
    assert.match(fitsTpmBudget({ promptTokens: 300_000, maxOutputTokens: 128_000, requestsPerMinute: 1 }, { ...COURSE, tpm: 1_000_000 }).reasons.join(), /context window/);
    assert.throws(() => fitsTpmBudget({ promptTokens: 0, maxOutputTokens: 100, requestsPerMinute: 1 }, COURSE), RangeError);
  });

  test("maxOutputForBudget gives the largest cap that still fits", () => {
    const cap = maxOutputForBudget(1500, 2, COURSE);
    assert.equal(cap, 3500);
    assert.equal(fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: cap, requestsPerMinute: 2 }, COURSE).fits, true);
    assert.equal(fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: cap + 1, requestsPerMinute: 2 }, COURSE).fits, false);
    assert.equal(maxOutputForBudget(6000, 2, COURSE), 0);
  });

  test("a charge one token over TPM does not fit", () => {
    const over = fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: 8501, requestsPerMinute: 1 }, COURSE);
    assert.deepEqual([over.fits, over.chargedTpm], [false, 10_001]);
    assert.match(over.reasons.join(), /10001 tokens per minute charged exceeds the deployment's 10000 TPM/);
  });

  test("an uneven division floors, so the cap never pushes the charge over TPM", () => {
    const cap = maxOutputForBudget(1500, 6, COURSE);
    assert.equal(cap, 166, "10,000 / 6 = 1,666.7 floors to 1,666 per request, so 166 is left for output");
    assert.equal(fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: cap, requestsPerMinute: 6 }, COURSE).chargedTpm, 9996);
    assert.equal(fitsTpmBudget({ promptTokens: 1500, maxOutputTokens: cap + 1, requestsPerMinute: 6 }, COURSE).fits, false);
  });

  test("with plenty of TPM, the model's own output limit binds", () => {
    assert.equal(maxOutputForBudget(1000, 1, { ...COURSE, tpm: 1_000_000 }), GPT_5_MINI.maxOutputTokens);
  });

  test("the table's answer setting fits the course deployment at the planned load", () => {
    const { maxOutputTokens } = chooseParams("answer", GPT_5_MINI);
    assert.equal(fitsTpmBudget({ promptTokens: 1500, maxOutputTokens, requestsPerMinute: 2 }, COURSE).fits, true);
  });
});
