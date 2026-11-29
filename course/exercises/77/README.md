# An MCP client: handshake and capability negotiation

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

SDK clients hide the protocol, which is fine until a server misbehaves, a host rejects a server, or an interviewer asks what actually happens on connect. This step writes the client side by hand over raw JSON-RPC (`rpc.ts` handles message IDs and responses), so you see every message.

Why a senior engineer cares: an agent that uses a Foundry IQ knowledge base's MCP endpoint (step 10.3, Foundry IQ knowledge bases and agentic retrieval) is an MCP client. Allow-listing `knowledge_base_retrieve` there is the client-side discipline this step builds.

## Theory

**The lifecycle.**

1. Client → `initialize` with the newest `protocolVersion` it supports, its own `capabilities` and `clientInfo`.
2. Server → its chosen `protocolVersion` (the same if it supports it, otherwise one it does), its `capabilities`, `serverInfo` and optional `instructions`.
3. If the client does not support the server's version it **disconnects** — never "try anyway".
4. Client → `notifications/initialized` (a notification: no `id`, no response). Only then normal requests.

**Capabilities are a contract.** A server that did not declare `tools` must not be sent `tools/list`; check before you ask rather than handling `-32601 Method not found` afterwards. Sub-flags such as `listChanged` or `subscribe` say which notifications to expect.

**Two kinds of failure.** The MCP 2025-11-25 specification separates them:

- **Tool execution errors** — a result with `isError: true`: API failures, business-rule refusals and **input validation errors** (a date in the wrong format, a value out of range). The model should see these and correct itself (step A1.2, The tool-calling loop with step limits).
- **Protocol errors** — a JSON-RPC `error` for problems with the request itself: malformed requests that do not fit the `tools/call` schema, server errors, and (in the specification) unknown tools, with code `-32602`.

Real servers differ: the official TypeScript SDK 1.32.2 returns an unknown tool as an `isError` result too (the interop test below checks this). So a client must handle **both forms** — throw protocol errors to your code, return `isError` results as outcomes — rather than assume where a given failure will appear. Mixing them up either crashes the agent or hides bugs.

**Lists are paginated** with `nextCursor`; follow it, but cap the pages — a buggy or hostile server can paginate forever. Cursors are opaque strings: `""` is still a cursor; a missing `nextCursor` ends the list (treat a non-compliant `null` the same way rather than sending it back).

**Hosts combine servers.** Two servers can both offer `search`; prefix tool names with the server (`policies__search`). MCP allows names up to 128 characters including `.`, but the major model APIs accept only `^[a-zA-Z0-9_-]{1,64}$` (step A1.1, Tool schemas and argument validation), so check the prefixed name before offering it to a model. And remember that a third-party server's descriptions and outputs are untrusted input to your model.

Tests run against a scripted fake server **and** a real SDK `McpServer`, both over `InMemoryTransport`.

**In production.** Handle `notifications/tools/list_changed` by refreshing the tool list, send `notifications/cancelled` on timeouts, implement `ping`, and compare your client with the SDK's `Client` — it does the same handshake plus request timeouts, progress and server-to-client requests (sampling, elicitation).

## Check questions

```question
prompt: "Your host connects to ten MCP servers run by different teams. An upgrade adds send_email to a \"read-only\" server. What does the host do at connect time and at call time?"
answer: "At connect time, check the tool list against a per-server allow-list, diff it against the pinned version and refuse unexpected tools. At call time, namespace names, put side effects behind approval (step A1.5, Human-in-the-loop approval for high-impact tools) and log which server produced each output."
explanation: >-
  Annotations come from the server, so a changed server can also change its hints; trust your allow-list.
```

```question
prompt: "The server answers initialize with a protocolVersion the client doesn't support. What does the client do?"
options:
  - "Tries anyway"
  - "Disconnects"
  - "Downgrades the server"
  - "Sends tools/list to check"
answer: "Disconnects"
explanation: >-
  Version negotiation is part of the contract; guessing leads to subtle failures.
```

```question
prompt: "Why cap the number of pages when following nextCursor?"
answer: "A buggy or hostile server can paginate forever. A cap bounds time and memory, and an empty string is still a valid cursor, so only a missing nextCursor ends the list."
explanation: >-
  Treat everything a third-party server returns as untrusted input.
```

## Hands-on

Implement in `index.ts` (types, `CLIENT_INFO` and `SUPPORTED_VERSIONS` are provided):

- `connect(transport)` → create an `RpcConnection`, `await rpc.start()`, request `initialize` with `{ protocolVersion: SUPPORTED_VERSIONS[0], capabilities: {}, clientInfo: CLIENT_INFO }`. If the returned version is not in `SUPPORTED_VERSIONS`, `await rpc.close()` and throw `unsupported protocol version: <v>`. Otherwise notify `notifications/initialized` and return `{ rpc, protocolVersion, serverInfo, capabilities (default {}), instructions? }`.
- `supports(session, capability)` → whether the server declared it.
- `listAllTools(session, maxPages = 10)` → throw `server does not support tools` if undeclared; request `tools/list` with `{}` then `{ cursor }` while `nextCursor` is a string (an empty string is a valid cursor; a missing or `null` one ends the list); return all tools; after `maxPages` requests that still have a `nextCursor`, throw `more than <maxPages> pages of tools`.
- `callTool(session, name, args)` → same capability check; request `tools/call` with `{ name, arguments: args }`; return `{ ok: !isError, text, structured? }` where `text` joins the `text` parts with `\n` (other part types skipped) and `structured` is `structuredContent` when present. JSON-RPC errors propagate as `RpcError`; `isError` results, including validation failures, are returned with `ok: false`.
- `toAgentTools(session, tools, prefix)` → step A1.2 (The tool-calling loop with step limits) tools named `<prefix>__<name>` (if that name does not match the exported `TOOL_NAME`, throw `tool name not accepted by model APIs: <name>`), `description` defaulting to `""`, the same `inputSchema`, and `run(args)` that calls the **original** tool name and returns `text`, or throws `Error(text)` when `ok` is false.

## Recap and next

You can walk the MCP lifecycle by hand, respect capabilities, tell tool execution errors from protocol errors, paginate safely and combine servers with namespaced, model-safe tool names. **Next:** step A1.8 (Agent evaluation and prompt injection) evaluates the agent and its resistance to prompt injection.
