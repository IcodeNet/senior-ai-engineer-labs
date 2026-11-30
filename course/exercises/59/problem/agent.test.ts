import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { live } from "./azure.ts";
import { AGENT_INSTRUCTIONS, FOUNDRY_API, MCP_TOOL, USER_TOKEN_INPUT, agentDefinitionProblems, agentResponseRequest, createAgentRequest, mcpTool, projectConnectionRequest } from "./index.ts";

const PROJECT = "https://northbank-ai.services.ai.azure.com/api/projects/faq";
const MCP_URL = "https://northbank-search.search.windows.net/knowledgebases/northbank-kb/mcp?api-version=2026-04-01";
const create = () => createAgentRequest(PROJECT, { agentName: "northbank-faq", model: "gpt-5-mini", connection: "northbank-kb-mcp", mcpUrl: MCP_URL, foundryToken: "foundry-token" });

describe("the project connection to the knowledge base", () => {
  test("targets the same stable MCP endpoint that mcpTool builds", () => {
    assert.equal(mcpTool("https://northbank-search.search.windows.net", "northbank-kb").server_url, MCP_URL);
  });

  test("is a RemoteTool connection (preview) that authenticates with the project's managed identity", () => {
    const id = "/subscriptions/s/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/northbank-ai/projects/faq";
    const call = projectConnectionRequest(id, "northbank-kb-mcp", MCP_URL, "arm-token");
    assert.equal(call.url, `https://management.azure.com${id}/connections/northbank-kb-mcp?api-version=2025-10-01-preview`);
    assert.deepEqual((call.body!.properties as Record<string, unknown>), { authType: "ProjectManagedIdentity", category: "RemoteTool", target: MCP_URL, isSharedToAll: true, audience: "https://search.azure.com/", metadata: { ApiType: "Azure" } });
    assert.throws(() => projectConnectionRequest("/subscriptions/s", "northbank-kb-mcp", MCP_URL, "t"), /project resource ID/);
  });
});

describe("creating the agent through the project endpoint", () => {
  test("posts a prompt agent version to the project's agents API", () => {
    const call = create();
    assert.equal(call.method, "POST");
    assert.equal(call.url, `${PROJECT}/agents/northbank-faq/versions?api-version=${FOUNDRY_API}`);
    assert.equal(call.headers.Authorization, "Bearer foundry-token");
    assert.equal(call.body.definition.kind, "prompt");
    assert.equal(call.body.definition.instructions, AGENT_INSTRUCTIONS);
    assert.deepEqual(agentDefinitionProblems(call.body), []);
  });

  test("the only tool is the knowledge base, and it allows only knowledge_base_retrieve", () => {
    const [tool] = create().body.definition.tools;
    assert.deepEqual(tool.allowed_tools, [MCP_TOOL]);
    assert.equal(tool.project_connection_id, "northbank-kb-mcp");
    assert.equal(tool.server_url, MCP_URL);
    const wide = create();
    wide.body.definition.tools[0].allowed_tools = [MCP_TOOL, "knowledge_base_admin"];
    assert.match(agentDefinitionProblems(wide.body).join(), /allowed_tools must be exactly \["knowledge_base_retrieve"\]/);
    const open = create();
    open.body.definition.tools[0].allowed_tools = [];
    assert.match(agentDefinitionProblems(open.body).join(), /allowed_tools must be exactly/);
  });

  test("the user's token reaches the knowledge base through a required structured input, never a stored value", () => {
    const body = create().body;
    assert.deepEqual(body.definition.tools[0].headers, { "x-ms-query-source-authorization": `{{${USER_TOKEN_INPUT}}}` });
    assert.deepEqual(body.definition.structured_inputs[USER_TOKEN_INPUT], { description: "The signed-in user's Azure AI Search token", required: true, schema: { type: "string" } });

    const missing = create();
    missing.body.definition.tools[0].headers = {};
    assert.match(agentDefinitionProblems(missing.body).join(), /x-ms-query-source-authorization is missing/);
    const stored = create();
    stored.body.definition.tools[0].headers = { "x-ms-query-source-authorization": "Bearer eyJhbGciOi" };
    assert.match(agentDefinitionProblems(stored.body).join("\n"), /must be a \{\{placeholder\}\}[\s\S]*holds a literal token/);
    const undeclared = create();
    undeclared.body.definition.structured_inputs = {};
    assert.match(agentDefinitionProblems(undeclared.body).join(), /structured input search_auth_token must be declared and required/);
  });

  test("a second tool, a missing connection or another server is caught", () => {
    const extra = create();
    extra.body.definition.tools.push({ ...extra.body.definition.tools[0], server_label: "web" });
    assert.match(agentDefinitionProblems(extra.body).join(), /has 2 tools/);
    const noConnection = create();
    noConnection.body.definition.tools[0].project_connection_id = "";
    noConnection.body.definition.tools[0].server_url = "https://mcp.example.com/sse";
    const text = agentDefinitionProblems(noConnection.body).join("\n");
    assert.match(text, /needs project_connection_id/);
    assert.match(text, /server_url must be the knowledge base MCP endpoint/);
  });

  test("bad endpoints, names and inputs are refused before anything is sent", () => {
    assert.throws(() => createAgentRequest("https://northbank.openai.azure.com", { agentName: "a", model: "m", connection: "c", mcpUrl: MCP_URL, foundryToken: "t" }), /not a Foundry project endpoint/);
    assert.throws(() => createAgentRequest(PROJECT, { agentName: "-bad", model: "m", connection: "c", mcpUrl: MCP_URL, foundryToken: "t" }), /agent names/);
    assert.throws(() => createAgentRequest(PROJECT, { agentName: "a", model: "m", connection: "c", mcpUrl: "https://x.example/mcp", foundryToken: "t" }), /MCP endpoint/);
  });
});

describe("asking the agent", () => {
  test("sends the user's search token as the structured input, and refuses without it", () => {
    const call = agentResponseRequest(PROJECT, { agentName: "northbank-faq", conversationId: "conv_1", question: " How do I freeze my card? ", userSearchToken: "user-token", foundryToken: "foundry-token" });
    assert.equal(call.url, `${PROJECT}/openai/v1/responses`);
    assert.deepEqual(call.body, { conversation: "conv_1", input: "How do I freeze my card?", agent_reference: { type: "agent_reference", name: "northbank-faq" }, structured_inputs: { search_auth_token: "user-token" } });
    assert.throws(() => agentResponseRequest(PROJECT, { agentName: "northbank-faq", conversationId: "conv_1", question: "Hi there", foundryToken: "t" }), /user's search token is required/);
  });
});

// Optional live check. It needs a Foundry project and a RemoteTool connection to the knowledge base, which the course's
// Bicep doesn't create, so it runs only when you set all three variables. It creates the agent and deletes it; it never
// invokes the agent, so no model tokens are billed.
const foundry = live && process.env.FOUNDRY_PROJECT_ENDPOINT && process.env.FOUNDRY_KB_CONNECTION && process.env.FOUNDRY_MODEL
  ? { endpoint: process.env.FOUNDRY_PROJECT_ENDPOINT, connection: process.env.FOUNDRY_KB_CONNECTION, model: process.env.FOUNDRY_MODEL, search: live.searchEndpoint }
  : undefined;
describe.runIf(foundry)("live: create the agent through the project endpoint, then delete it", () => {
  test("the service stores the knowledge base tool with only knowledge_base_retrieve", async () => {
    const env = foundry!;
    const token = execFileSync("az", ["account", "get-access-token", "--scope", "https://ai.azure.com/.default", "--query", "accessToken", "-o", "tsv"], { encoding: "utf8" }).trim();
    const call = createAgentRequest(env.endpoint, { agentName: "northbank-faq-course", model: env.model, connection: env.connection, mcpUrl: mcpTool(env.search, "northbank-kb").server_url, foundryToken: token });
    try {
      const response = await fetch(call.url, { method: call.method, headers: call.headers, body: JSON.stringify(call.body) });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body?.error ?? body));
      assert.deepEqual(body.definition.tools[0].allowed_tools, [MCP_TOOL]);
    } finally {
      await fetch(`${env.endpoint.replace(/\/+$/, "")}/agents/northbank-faq-course?api-version=${FOUNDRY_API}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    }
  }, 120000);
});
