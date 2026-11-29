import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { FILTERED_MESSAGE, HARM_CATEGORIES, interpretChat, northbankRaiPolicy, toApiResponse, validateRaiPolicy, type RaiPolicy } from "./index.ts";

const policy = () => northbankRaiPolicy("northbank-competitors");
const tweak = (edit: (p: RaiPolicy) => void) => {
  const p = policy();
  edit(p);
  return validateRaiPolicy(p);
};

describe("the deployment's content-filter policy", () => {
  test("the course policy uses the raiPolicies shape and passes its own validator", () => {
    const p = policy();
    assert.equal(p.basePolicyName, "Microsoft.DefaultV2");
    assert.equal(p.contentFilters.filter((f) => HARM_CATEGORIES.includes(f.name as never)).length, 8, "four harms on Prompt and Completion");
    assert.ok(p.contentFilters.every((f) => f.enabled && f.blocking));
    assert.deepEqual(validateRaiPolicy(p), []);
  });

  test("a threshold below the course policy is rejected; a stricter one is fine", () => {
    assert.deepEqual(tweak((p) => (p.contentFilters[0].severityThreshold = "High")), ["Hate on Prompt filters only High severity; the course requires Medium or stricter"]);
    assert.deepEqual(tweak((p) => (p.contentFilters[0].severityThreshold = "Low")), []);
  });

  test("disabled, non-blocking or missing filters are rejected, Prompt Shields included", () => {
    assert.deepEqual(tweak((p) => (p.contentFilters.find((f) => f.name === "Selfharm" && f.source === "Completion")!.blocking = false)), ["Selfharm on Completion must be enabled and blocking"]);
    assert.deepEqual(tweak((p) => (p.contentFilters = p.contentFilters.filter((f) => f.name !== "Jailbreak"))), ["Jailbreak (Prompt Shields) on Prompt must be enabled and blocking"]);
    assert.deepEqual(tweak((p) => (p.contentFilters.find((f) => f.name === "Indirect Attack")!.enabled = false)), ["Indirect Attack (Prompt Shields) on Prompt must be enabled and blocking"]);
    assert.deepEqual(tweak((p) => (p.customBlocklists = p.customBlocklists.filter((b) => b.source !== "Completion"))), ["a blocking custom blocklist is required on Completion"]);
  });

  test("enabled and blocking are both required: one without the other is rejected", () => {
    assert.deepEqual(tweak((p) => (p.contentFilters.find((f) => f.name === "Violence" && f.source === "Prompt")!.enabled = false)), ["Violence on Prompt must be enabled and blocking"]);
    assert.deepEqual(tweak((p) => (p.contentFilters.find((f) => f.name === "Jailbreak")!.blocking = false)), ["Jailbreak (Prompt Shields) on Prompt must be enabled and blocking"]);
    assert.deepEqual(tweak((p) => (p.contentFilters.find((f) => f.name === "Indirect Attack")!.blocking = false)), ["Indirect Attack (Prompt Shields) on Prompt must be enabled and blocking"]);
    assert.deepEqual(tweak((p) => (p.customBlocklists = p.customBlocklists.map((b) => ({ ...b, blocking: false })))), ["a blocking custom blocklist is required on Prompt", "a blocking custom blocklist is required on Completion"]);
  });
});

describe("handling filter results", () => {
  const blockedPrompt = {
    status: 400,
    body: {
      error: {
        code: "content_filter",
        status: 400,
        innererror: {
          code: "ResponsibleAIPolicyViolation",
          content_filter_result: { hate: { filtered: false, severity: "safe" }, jailbreak: { filtered: true, detected: true }, custom_blocklists: { filtered: true, details: [{ filtered: true, id: "northbank-competitors" }] } },
        },
      },
    },
  };
  const filteredCompletion = {
    status: 200,
    body: { choices: [{ finish_reason: "content_filter", message: { content: "" }, content_filter_results: { violence: { filtered: true, severity: "medium" }, hate: { filtered: false, severity: "safe" } } }] },
  };

  test("a prompt blocked with a 400 content_filter error is a safe abstention, not a 500; blocklist matches are reported", () => {
    const outcome = interpretChat(blockedPrompt);
    assert.deepEqual(outcome, { kind: "filtered", stage: "prompt", categories: ["jailbreak"], blocklists: ["northbank-competitors"] });
    assert.deepEqual(toApiResponse(outcome), {
      status: 200,
      body: { answer: FILTERED_MESSAGE, abstained: true, reason: "content-filtered-prompt" },
      audit: { categories: ["jailbreak"], blocklists: ["northbank-competitors"] },
    });
  });

  test("only blocklist entries that the filter result marks as filtered are reported", () => {
    const result = { hate: { filtered: false, severity: "safe" }, custom_blocklists: { filtered: true, details: [{ filtered: true, id: "northbank-competitors" }, { filtered: false, id: "other-list" }] } };
    assert.deepEqual(interpretChat({ status: 400, body: { error: { code: "content_filter", innererror: { content_filter_result: result } } } }), { kind: "filtered", stage: "prompt", categories: [], blocklists: ["northbank-competitors"] });
  });

  test('a completion with finish_reason "content_filter" is a safe abstention with its reason', () => {
    const outcome = interpretChat(filteredCompletion);
    assert.deepEqual(outcome, { kind: "filtered", stage: "completion", categories: ["violence"], blocklists: [] });
    assert.equal(toApiResponse(outcome).status, 200);
    assert.equal(toApiResponse(outcome).body.reason, "content-filtered-completion");
  });

  test("an answer passes through; filters that did not run make it abstain; other errors are upstream errors", () => {
    const ok = { status: 200, body: { choices: [{ finish_reason: "stop", message: { content: "No fee [S1]." }, content_filter_results: { hate: { filtered: false } } }] } };
    assert.deepEqual(toApiResponse(interpretChat(ok)), { status: 200, body: { answer: "No fee [S1].", abstained: false } });
    const unfiltered = { status: 200, body: { choices: [{ finish_reason: "stop", message: { content: "x" }, content_filter_results: { error: { code: 1, message: "timeout" } } }] } };
    assert.equal(toApiResponse(interpretChat(unfiltered)).body.reason, "content-filters-did-not-run");
    assert.deepEqual(interpretChat({ status: 400, body: { error: { code: "invalid_request" } } }), { kind: "upstream-error", status: 400 });
    assert.equal(toApiResponse(interpretChat({ status: 500, body: {} })).status, 502);
  });
});
