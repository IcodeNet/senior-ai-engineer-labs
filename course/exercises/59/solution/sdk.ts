// The Foundry SDK adapter: the same AgentClient as restAgentClient, through @azure/ai-projects and its OpenAI client.
import { AIProjectClient } from "@azure/ai-projects";
import {
  agentResponseRequest,
  createAgentRequest,
  failureForStatus,
  foundryToken,
  readAgentVersion,
  readAnswer,
  type AgentClient,
  type AgentResult,
  type Fetch,
  type HttpCall,
  type TokenProvider,
} from "./index.ts";

type ClientOptions = NonNullable<ConstructorParameters<typeof AIProjectClient>[2]>;
type HttpClient = NonNullable<ClientOptions["httpClient"]>;
type PipelineRequest = Parameters<HttpClient["sendRequest"]>[0];

/** Response headers in the shape the Azure core pipeline reads. */
function pipelineHeaders(headers: Headers) {
  const map = new Map<string, string>();
  headers.forEach((value, name) => map.set(name.toLowerCase(), value));
  return {
    get: (name: string) => map.get(name.toLowerCase()),
    has: (name: string) => map.has(name.toLowerCase()),
    set: (name: string, value: string | number | boolean) => void map.set(name.toLowerCase(), String(value)),
    delete: (name: string) => void map.delete(name.toLowerCase()),
    toJSON: () => Object.fromEntries(map),
    [Symbol.iterator]: () => map.entries(),
  };
}

/** An Azure core HttpClient that sends through `fetch`, so the project client's own operations use the injected transport. */
function fetchHttpClient(send: Fetch): HttpClient {
  return {
    async sendRequest(request: PipelineRequest) {
      if (request.body !== undefined && request.body !== null && typeof request.body !== "string") throw new Error("only JSON request bodies are sent");
      const response = await send(request.url, { method: request.method, headers: request.headers.toJSON(), body: request.body ?? undefined });
      return { request, status: response.status, headers: pipelineHeaders(response.headers), bodyAsText: await response.text() } as unknown as Awaited<ReturnType<HttpClient["sendRequest"]>>;
    },
  };
}

/**
 * The SDK adapter. It builds the same request bodies with createAgentRequest and agentResponseRequest, then sends them
 * with `project.agents.createVersion` and the project's OpenAI client (`getOpenAIClient().responses.create`). Both clients
 * go through one `fetch` (injected in tests) and authenticate with the credential's bearer token, never a key. Retries
 * are off, as on the REST path, and every SDK error maps to the same failures as the REST adapter. It never throws.
 */
export function sdkAgentClient(projectEndpoint: string, options: { credential: TokenProvider; fetch?: Fetch }): AgentClient {
  const base: Fetch = options.fetch ?? ((url, init) => fetch(url, init));
  const endpoint = projectEndpoint.replace(/\/+$/, "");

  async function call<T>(build: (token: string) => HttpCall, run: (client: AIProjectClient, request: HttpCall, send: Fetch) => Promise<unknown>, read: (body: unknown) => T | null): Promise<AgentResult<T>> {
    let request: HttpCall;
    try {
      request = build("validate");
    } catch {
      return { ok: false, failure: "invalid-input", status: null };
    }
    // Record whether the credential or the transport failed, so an error without a status maps the same way as on REST.
    let tokenFailed = false;
    let transportFailed = false;
    const credential = {
      async getToken(scopes: string | string[]) {
        const token = await foundryToken({ getToken: () => options.credential.getToken(scopes) });
        if (token === null) {
          tokenFailed = true;
          throw new Error("no token");
        }
        return { token, expiresOnTimestamp: Date.now() + 5 * 60_000 };
      },
    };
    const send: Fetch = async (url, init) => {
      try {
        return await base(url, init);
      } catch (error) {
        transportFailed = true;
        throw error;
      }
    };
    try {
      const client = new AIProjectClient(endpoint, credential, { httpClient: fetchHttpClient(send), retryOptions: { maxRetries: 0 } });
      const value = read(await run(client, request, send));
      return value === null ? { ok: false, failure: "malformed-response", status: 200 } : { ok: true, value };
    } catch (error) {
      if (tokenFailed) return { ok: false, failure: "unauthorized", status: null };
      if (transportFailed) return { ok: false, failure: "transport-error", status: null };
      const status = statusOf(error);
      if (status !== null && (status < 200 || status > 299)) return { ok: false, failure: failureForStatus(status), status };
      return { ok: false, failure: "malformed-response", status: status ?? 200 };
    }
  }

  return {
    createAgent: (o) =>
      call(
        (token) => createAgentRequest(endpoint, { ...o, foundryToken: token }),
        (client, request) => {
          const body = request.body as { description?: string; definition: Parameters<AIProjectClient["agents"]["createVersion"]>[1] };
          return client.agents.createVersion(o.agentName, body.definition, { description: body.description });
        },
        readAgentVersion,
      ),
    ask: (i) =>
      call(
        (token) => agentResponseRequest(endpoint, { ...i, foundryToken: token }),
        (client, request, send) =>
          // Learn's samples pass agent_reference and structured_inputs in the second argument's `body`, which the project
          // client merges into the request body. They go in the body here, so the request is the same JSON as the REST path.
          client
            .getOpenAIClient()
            .withOptions({ fetch: send as never, maxRetries: 0 })
            .responses.create(request.body as never),
        readAnswer,
      ),
  };
}

/** The HTTP status on an SDK error: `statusCode` on Azure core's RestError, `status` on the OpenAI client's APIError. */
function statusOf(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const e = error as { statusCode?: unknown; status?: unknown };
  const status = typeof e.statusCode === "number" ? e.statusCode : typeof e.status === "number" ? e.status : null;
  return status !== null && Number.isInteger(status) ? status : null;
}
