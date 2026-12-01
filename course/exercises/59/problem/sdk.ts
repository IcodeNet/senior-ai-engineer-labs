// The Foundry SDK adapter: the same AgentClient as restAgentClient, through @azure/ai-projects and its OpenAI client.
import { AIProjectClient } from "@azure/ai-projects";
import { type AgentClient, type Fetch, type TokenProvider } from "./index.ts";

/**
 * The SDK adapter. It builds the same request bodies with createAgentRequest and agentResponseRequest, then sends them
 * with `project.agents.createVersion` and the project's OpenAI client (`getOpenAIClient().responses.create`). Both clients
 * go through one `fetch` (injected in tests) and authenticate with the credential's bearer token, never a key. Retries
 * are off, as on the REST path, and every SDK error maps to the same failures as the REST adapter. It never throws.
 */
export function sdkAgentClient(projectEndpoint: string, options: { credential: TokenProvider; fetch?: Fetch }): AgentClient {
  // TODO: validate with createAgentRequest / agentResponseRequest first: invalid input → invalid-input, nothing sent.
  // TODO: new AIProjectClient(endpoint, credential, { httpClient, retryOptions: { maxRetries: 0 } }), where httpClient sends
  // TODO:   through the injected fetch; ask uses getOpenAIClient().withOptions({ fetch, maxRetries: 0 }).responses.create(body).
  // TODO: map errors as the REST adapter does: no token → unauthorized, fetch threw → transport-error, statusCode (RestError)
  // TODO:   or status (APIError) → failureForStatus, anything else → malformed-response.
  void AIProjectClient;
  throw new Error("Not implemented: sdkAgentClient");
}
