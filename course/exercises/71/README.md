# Tool schemas and argument validation

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

Advanced A1 builds an **expenses assistant** for a fictional firm: it looks up policy, converts currencies and submits or refunds claims. Every capability is a **tool** the model can ask to call. A tool definition has three parts — a name, a description and a JSON Schema for its input — and all three are **prompt**: the model chooses tools and fills arguments from them. Vague descriptions and loose schemas produce wrong calls.

Why a senior engineer cares: the same rule runs through the Search foundation. Module 6 accepts only structured caller clauses and builds the governance filter on the server (step 6.1, Approved-only and in-date, enforced on the server), and Module 10's MCP server rejects a `filter` argument with a strict schema (step 10.2, Azure AI Search as an MCP tool). Here you build that validator yourself.

## Theory

Function calling does not make a model's output trustworthy. It returns a name and a JSON *string*; the name can be invented, the JSON can be broken and the values can be out of range, even with "strict" structured-output modes (which constrain shape, not business rules). So:

1. **Validate in code, before running anything.** Type, required fields, enums, ranges, patterns, sizes, and `additionalProperties: false` so the model cannot smuggle extra fields such as `"approve": true`. Check keys with `Object.hasOwn`, never `in`: `"constructor" in {}` is `true`, so `in` lets inherited names slip past both the required and the extra-property checks. And reject `__proto__`, `constructor` and `prototype` outright — `JSON.parse('{"__proto__":{"approve":true}}')` creates an own `__proto__` key, and a later `Object.assign({}, args)` would make `approve` readable on the result (prototype pollution).
2. **Return errors the model can fix.** "`$.amount: must be >= 0.01`" lets the next turn correct itself; a stack trace or a silent failure does not.
3. **Lint the definitions.** Tool names must match `^[a-zA-Z0-9_-]{1,64}$` for the major APIs; every property needs a description.

Validation is a guard, not authorisation: who may submit or refund is decided by your backend (steps A1.5 and A1.8), never by the schema or the model.

**In production.** In production use a full validator (Ajv, or Zod with JSON Schema export) rather than a subset, and compare your schemas with the provider's strict-mode rules. Count invalid calls per tool: a rising rate after a model upgrade is a regression signal.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Integrate custom tools into your agent](https://learn.microsoft.com/en-us/training/modules/build-agent-with-custom-tools/) · module · about 50 min · alongside this step. The options for custom tools in Foundry Agent Service and how an agent calls them, with an exercise.
<!-- learn:end -->

## Check questions

```question
prompt: "Your agent sometimes calls submit_expense with an amount in pence instead of pounds, and once with a category that doesn't exist. What do you change?"
answer: "Put the unit in the name and description (amount_gbp), use an enum for category, add ranges and an example, validate in code before running, return validation errors the model can act on, and log invalid calls per tool as an evaluation signal."
explanation: >-
  The definition is prompt and the validator is the guard. Neither is authorization; the backend still decides who may submit.
```

```question
prompt: "Why check keys with Object.hasOwn instead of the in operator?"
options:
  - "in is slower"
  - "in also sees inherited names such as constructor, so a missing required key or a smuggled extra key can slip past the checks"
  - "Object.hasOwn also validates types"
  - "They behave the same for parsed JSON"
answer: "in also sees inherited names such as constructor, so a missing required key or a smuggled extra key can slip past the checks"
explanation: >-
  "constructor" in {} is true. Reject __proto__, constructor and prototype outright too, because they enable prototype pollution after a later Object.assign.
```

```question
prompt: "A provider's strict structured-output mode guarantees the arguments match your JSON Schema. Can you skip your own validation?"
answer: "No. Strict modes constrain shape, not business rules, and the tool name can still be wrong. Validate in code, every call, before anything runs."
explanation: >-
  Defence in depth: the model's output is untrusted input, exactly like a client request to the Northbank API.
```

## Hands-on

Implement in `index.ts` (the types and `formatErrors` are provided):

- `validateArgs(schema, value, path = "$")` → `ValidationError[]` for the supported JSON Schema subset. Messages:
  - wrong type: `expected <type>` (`string`, `number`, `integer`, `boolean`, `array`, `object`); `NaN`/`Infinity` are not numbers, arrays and `null` are not objects; a wrong type stops further checks on that value;
  - `enum` → `must be one of: A, B`; `minLength`/`maxLength` → `must be at least|at most N characters`; `pattern` → `must match pattern P`; `minimum`/`maximum` → `must be >= N` / `must be <= N`; `maxItems` → `must have at most N items`;
  - objects (use `Object.hasOwn` for every key check): a required key that is not an own property → path `$.key`, `required`; any own key in `RESERVED_KEYS` → `reserved property name` (even when extra keys are allowed); otherwise, with `additionalProperties: false`, a key not defined in `properties` → `unexpected property`; recurse into present properties (`$.key`) and array items (`$.key[0]`).
- `parseToolCall(tools, { name, arguments })` → `{ ok: true, name, args }` or `{ ok: false, error, message, details }`:
  - unknown name → `unknown-tool`, message `Unknown tool "<name>". Available tools: a, b`;
  - unparseable JSON → `invalid-json`, message `Arguments are not valid JSON`;
  - schema errors → `invalid-arguments`, `details` from `validateArgs`, message `Invalid arguments: ` + `formatErrors(details)`.
- `lintToolDefinition(tool)` → problems, in this order: bad name (`name must match ^[a-zA-Z0-9_-]{1,64}$`); description shorter than 20 characters after trimming (`description is too short to guide the model`); non-object input schema (`inputSchema must be an object schema`, then stop); each required key that is not a property (`required property "<key>" is not defined`); for each property in order, a reserved name (`property "<key>" uses a reserved name`) and a missing description (`property "<key>" has no description`); `additionalProperties` not `false` (`inputSchema should set additionalProperties: false`).

## Recap and next

You can design tool definitions that guide the model, validate arguments against a schema in code (own keys only, reserved names refused, no extra properties), return errors the model can fix, and lint definitions before you ship them. **Next:** step A1.2 (The tool-calling loop with step limits) runs those tools in a bounded loop.
