import { afterEach, beforeEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { FOUNDRY_SCOPE, USER_TOKEN_INPUT, agentResponseRequest, createAgentRequest, failureForStatus, readAnswer, restAgentClient, sdkAgentClient, type AgentClient, type Fetch, type TokenProvider } from "./index.ts";

// Every test runs offline: requests go to an injected fetch, and the global fetch throws if anything tries to reach the network.
const PROJECT = "https://northbank-ai.services.ai.azure.com/api/projects/faq";
const MCP_URL = "https://northbank-search.search.windows.net/knowledgebases/northbank-kb/mcp?api-version=2026-04-01";
const AGENT = { agentName: "northbank-faq", model: "gpt-5-mini", connection: "northbank-kb-mcp", mcpUrl: MCP_URL };
const QUESTION = { agentName: "northbank-faq", conversationId: "conv_1", question: "What does an overdraft cost?", userSearchToken: "user-search-token" };
const VERSION_BODY = { object: "agent.version", id: "northbank-faq:1", name: "northbank-faq", version: "1", created_at: 1767225600, definition: { kind: "prompt", model: "gpt-5-mini" } };
const ANSWER_BODY = {
  id: "resp_1",
  object: "response",
  created_at: 1767225600,
  status: "completed",
  model: "gpt-5-mini",
  output: [
    { type: "mcp_call", id: "mcp_1", name: "knowledge_base_retrieve", server_label: "northbank-kb" },
    { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "An unarranged overdraft costs 39.9% EAR [1].", annotations: [] }] },
  ],
};

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}
/** A fake transport: records each request and answers from `reply`. */
function transport(reply: (seen: Seen) => Response | Promise<Response>) {
  const requests: Seen[] = [];
  const fetch: Fetch = async (url, init) => {
    const headers = Object.fromEntries([...new Headers(init.headers).entries()].map(([k, v]) => [k.toLowerCase(), v]));
    const seen: Seen = { method: String(init.method), url: String(url), headers, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body };
    requests.push(seen);
    return reply(seen);
  };
  return { fetch, requests };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const credential = (): TokenProvider & { scopes: string[] } => {
  const scopes: string[] = [];
  return {
    scopes,
    async getToken(s) {
      scopes.push(...(Array.isArray(s) ? s : [s]));
      return { token: "foundry-token", expiresOnTimestamp: Date.now() + 3_600_000 };
    },
  };
};
const ADAPTERS: [string, (fetch: Fetch, c?: TokenProvider) => AgentClient][] = [
  ["REST", (fetch, c = credential()) => restAgentClient(PROJECT, { credential: c, fetch })],
  ["SDK", (fetch, c = credential()) => sdkAgentClient(PROJECT, { credential: c, fetch })],
];

const realFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("a test tried to reach the network");
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the Foundry SDK adapter sends the REST path's requests", () => {
  test("createAgent: POST /agents/{name}/versions?api-version=v1, bearer only, and the REST body", async () => {
    const t = transport(() => json(200, VERSION_BODY));
    const c = credential();
    const result = await sdkAgentClient(PROJECT, { credential: c, fetch: t.fetch }).createAgent(AGENT);
    assert.deepEqual(result, { ok: true, value: { name: "northbank-faq", version: "1" } });
    assert.equal(t.requests.length, 1);
    const [r] = t.requests;
    assert.equal(r.method, "POST");
    const url = new URL(r.url);
    assert.equal(url.origin + url.pathname, `${PROJECT}/agents/northbank-faq/versions`);
    assert.deepEqual([...url.searchParams], [["api-version", "v1"]]);
    assert.equal(r.headers.authorization, "Bearer foundry-token");
    assert.equal(r.headers["content-type"], "application/json");
    assert.ok(!Object.keys(r.headers).some((h) => /api-key|ocp-apim|x-ms-key/i.test(h)), "no key header");
    assert.deepEqual(r.body, createAgentRequest(PROJECT, { ...AGENT, foundryToken: "x" }).body);
    assert.deepEqual(c.scopes, [FOUNDRY_SCOPE]);
  });

  test("ask: POST /openai/v1/responses through the project's OpenAI client, bearer only, and the REST body", async () => {
    const t = transport(() => json(200, ANSWER_BODY));
    const result = await sdkAgentClient(PROJECT, { credential: credential(), fetch: t.fetch }).ask(QUESTION);
    assert.deepEqual(result, { ok: true, value: { responseId: "resp_1", text: "An unarranged overdraft costs 39.9% EAR [1]." } });
    assert.equal(t.requests.length, 1);
    const [r] = t.requests;
    assert.equal(r.method, "POST");
    assert.equal(r.url, `${PROJECT}/openai/v1/responses`);
    assert.equal(r.headers.authorization, "Bearer foundry-token");
    assert.ok(!Object.keys(r.headers).some((h) => /api-key|ocp-apim|x-ms-key/i.test(h)), "no key header");
    const rest = agentResponseRequest(PROJECT, { ...QUESTION, foundryToken: "x" });
    assert.deepEqual(r.body, rest.body);
    assert.deepEqual((r.body as Record<string, unknown>).structured_inputs, { [USER_TOKEN_INPUT]: "user-search-token" }, "the user's token travels as a structured input, not a header");
  });

  test("invalid input sends nothing and asks for no token, on both adapters", async () => {
    for (const [name, make] of ADAPTERS) {
      const t = transport(() => json(200, VERSION_BODY));
      const c = credential();
      const client = make(t.fetch, c);
      assert.deepEqual(await client.createAgent({ ...AGENT, agentName: "-bad-" }), { ok: false, failure: "invalid-input", status: null }, name);
      assert.deepEqual(await client.createAgent({ ...AGENT, mcpUrl: "https://evil.example/mcp" }), { ok: false, failure: "invalid-input", status: null }, name);
      assert.deepEqual(await client.ask({ ...QUESTION, userSearchToken: undefined }), { ok: false, failure: "invalid-input", status: null }, name);
      assert.deepEqual(await sdkAgentClient("https://evil.example/api/projects/x", { credential: c, fetch: t.fetch }).ask(QUESTION), { ok: false, failure: "invalid-input", status: null }, name);
      assert.equal(t.requests.length, 0, name);
      assert.equal(c.scopes.length, 0, name);
    }
  });
});

describe("SDK errors map to the REST path's fail-closed results", () => {
  const statuses: [number, string][] = [
    [400, "rejected"],
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not-found"],
    [409, "rejected"],
    [429, "throttled"],
    [500, "service-error"],
    [503, "service-error"],
  ];
  test("each HTTP error status gives the same failure, once, with no retry", async () => {
    for (const [status, failure] of statuses) {
      assert.equal(failureForStatus(status), failure);
      for (const [name, make] of ADAPTERS) {
        const t = transport(() => json(status, { error: { code: "x", message: "the model's prompt was: secret" } }));
        const client = make(t.fetch);
        assert.deepEqual(await client.createAgent(AGENT), { ok: false, failure, status }, `${name} create ${status}`);
        assert.deepEqual(await client.ask(QUESTION), { ok: false, failure, status }, `${name} ask ${status}`);
        assert.equal(t.requests.length, 2, `${name} ${status}: no retries`);
      }
    }
  });

  test("a failing credential, a failing transport and a malformed body fail closed and never throw", async () => {
    const broken: TokenProvider[] = [
      { getToken: async () => { throw new Error("az login needed"); } },
      { getToken: async () => null },
      { getToken: async () => ({ token: "", expiresOnTimestamp: 0 }) },
    ];
    for (const [name, make] of ADAPTERS) {
      for (const c of broken) {
        const t = transport(() => json(200, VERSION_BODY));
        assert.deepEqual(await make(t.fetch, c).createAgent(AGENT), { ok: false, failure: "unauthorized", status: null }, name);
        assert.equal(t.requests.length, 0, `${name}: nothing is sent without a token`);
      }
      const down = transport(() => { throw new TypeError("fetch failed"); });
      assert.deepEqual(await make(down.fetch).createAgent(AGENT), { ok: false, failure: "transport-error", status: null }, name);
      assert.deepEqual(await make(down.fetch).ask(QUESTION), { ok: false, failure: "transport-error", status: null }, name);
      const garbage = transport(() => new Response("<html>not json</html>", { status: 200, headers: { "content-type": "application/json" } }));
      assert.deepEqual(await make(garbage.fetch).ask(QUESTION), { ok: false, failure: "malformed-response", status: 200 }, name);
    }
  });
});

describe("parity: the REST and SDK adapters give identical results for the same fixtures", () => {
  const fixtures: [string, () => Response][] = [
    ["a created version", () => json(200, VERSION_BODY)],
    ["a completed answer", () => json(200, ANSWER_BODY)],
    ["two text parts", () => json(200, { ...ANSWER_BODY, output: [{ type: "message", content: [{ type: "output_text", text: "A " }, { type: "output_text", text: "B" }] }] })],
    ["an incomplete answer", () => json(200, { ...ANSWER_BODY, status: "incomplete" })],
    ["no text", () => json(200, { ...ANSWER_BODY, output: [{ type: "mcp_call" }] })],
    ["only output_text, no output", () => json(200, { id: "resp_2", status: "completed", output_text: "from the SDK helper only", output: [] })],
    ["a version without a version", () => json(200, { ...VERSION_BODY, version: undefined })],
    ["an inherited-looking name", () => json(200, { ...VERSION_BODY, name: "" })],
    ["an empty object", () => json(200, {})],
    ["throttled", () => json(429, { error: { code: "rate_limit" } })],
    ["unauthorized", () => json(401, {})],
    ["server error", () => json(500, { error: { message: "boom" } })],
    ["not JSON", () => new Response("oops", { status: 200, headers: { "content-type": "application/json" } })],
    ["a minimal version without a definition", () => json(200, { name: "northbank-faq", version: "1" })],
    ["a version with an empty definition", () => json(200, { name: "northbank-faq", version: "1", definition: {} })],
    ["a version whose definition is a string", () => json(200, { name: "northbank-faq", version: "1", definition: "prompt" })],
    ["a version whose definition is a list", () => json(200, { name: "northbank-faq", version: "1", definition: [] })],
    ["a 201 with a full version", () => json(201, VERSION_BODY)],
    ["a 204 with no body", () => new Response(null, { status: 204 })],
    ["a 200 with an empty body", () => new Response("", { status: 200, headers: { "content-type": "application/json" } })],
  ];
  test("createAgent and ask agree on every fixture, and send the same method, URL and body", async () => {
    for (const [name, reply] of fixtures) {
      const results: unknown[][] = [];
      const sent: Seen[][] = [];
      for (const [, make] of ADAPTERS) {
        const t = transport(reply);
        const client = make(t.fetch);
        results.push([await client.createAgent(AGENT), await client.ask(QUESTION)]);
        sent.push(t.requests);
      }
      assert.deepEqual(results[1], results[0], name);
      const shape = (s: Seen[]) => s.map((r) => ({ method: r.method, url: r.url.replace(/\?.*$/, "") + (new URL(r.url).search || ""), body: r.body, authorization: r.headers.authorization }));
      assert.deepEqual(shape(sent[1]), shape(sent[0]), `${name}: same requests`);
    }
  });

  test("readAnswer reads only the output messages, not the SDK's output_text convenience", () => {
    assert.equal(readAnswer({ id: "r", status: "completed", output_text: "x", output: [] }), null);
    assert.equal(readAnswer(Object.create({ id: "r", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "x" }] }] })), null);
    assert.deepEqual(readAnswer(ANSWER_BODY), { responseId: "resp_1", text: "An unarranged overdraft costs 39.9% EAR [1]." });
  });
});

describe("input is read once, so a getter that changes between reads can't make an adapter throw", () => {
  test("a question that is valid on the first read and empty after it: both adapters read it once and agree", async () => {
    for (const [name, make] of ADAPTERS) {
      let reads = 0;
      const flipping = { ...QUESTION, get question() { reads++; return reads === 1 ? QUESTION.question : ""; } };
      const t = transport(() => json(200, ANSWER_BODY));
      let result: unknown;
      await assert.doesNotReject(async () => (result = await make(t.fetch).ask(flipping)), name);
      assert.deepEqual(result, { ok: true, value: { responseId: "resp_1", text: "An unarranged overdraft costs 39.9% EAR [1]." } }, name);
      assert.equal(reads, 1, `${name} reads the question once`);
      assert.equal((t.requests[0].body as Record<string, unknown>).input, QUESTION.question, name);
    }
  });

  test("an agent name that flips, and fields that throw when read, give invalid-input or a consistent request, never an exception", async () => {
    for (const [name, make] of ADAPTERS) {
      let reads = 0;
      const flipping = { ...AGENT, get agentName() { reads++; return reads === 1 ? "northbank-faq" : "-bad-"; } };
      const t = transport(() => json(200, VERSION_BODY));
      const created = await make(t.fetch).createAgent(flipping);
      assert.deepEqual(created, { ok: true, value: { name: "northbank-faq", version: "1" } }, name);
      assert.equal(reads, 1, name);
      assert.match(t.requests[0].url, /\/agents\/northbank-faq\/versions/, name);
      const throwing = { ...QUESTION, get question(): string { throw new Error("boom"); } };
      assert.deepEqual(await make(t.fetch).ask(throwing), { ok: false, failure: "invalid-input", status: null }, name);
      assert.deepEqual(await make(t.fetch).ask(null as never), { ok: false, failure: "invalid-input", status: null }, name);
      assert.deepEqual(await make(t.fetch).createAgent(Object.create(AGENT)), { ok: false, failure: "invalid-input", status: null }, `${name}: inherited fields aren't read`);
    }
  });

  test("an unreadable 2xx reports its real status on both adapters", async () => {
    for (const [name, make] of ADAPTERS) {
      const t = transport(() => new Response(null, { status: 204 }));
      assert.deepEqual(await make(t.fetch).createAgent(AGENT), { ok: false, failure: "malformed-response", status: 204 }, name);
      assert.deepEqual(await make(t.fetch).ask(QUESTION), { ok: false, failure: "malformed-response", status: 204 }, name);
    }
  });
});
