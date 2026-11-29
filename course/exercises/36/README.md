# Approved-only and in-date, enforced on the server

> **Cost notice.** The live test loads the corpus into the Northbank index and sends one query to the billable search service that **Set up Azure** creates (step 3.1, Provision Azure AI Search with Bicep). Without Azure, the live test is skipped and the offline tests still check your code.

## Concept

Northbank's rule is simple: only approved, in-date answers may reach a model or a customer. Step 2.3 (Query syntax and OData filters) wrote that rule as an OData filter. This step makes it impossible to skip. The server builds every query, the governance filter is always its first top-level conjunct, and nothing the caller sends can widen it:

```text
 caller ──► { search, filter: [clauses], top } ──► server query builder ──► gate ──► Azure AI Search ──► hit check
            structured, allow-listed               (governance) and (…)    isGoverned               assertGovernedHits
            no raw OData, no dates, no status       date from server clock
```

Why a senior engineer cares: a governance filter that the client, the prompt or a "please only use approved content" instruction is responsible for is a suggestion. Auditors, and the first draft answer that leaks, judge the system by what the server enforces.

## Theory

**Where enforcement lives.** The browser and the mobile app are untrusted: anyone can edit a request. A system prompt is not a control either: a model can ignore it, and by then the draft text is already in its context. The only place the rule holds is the backend that calls Azure AI Search, and that is where the filter is built, every time.

**Concatenation is not composition.** `(${governance}) and (${callerFilter})` looks safe, but OData `and` binds tighter than `or`. A caller filter of `sourceUri eq 'x') or (true` closes the bracket early and produces `(governance) and (sourceUri eq 'x') or (true)`, which matches every document. Escaping helps only for values. Expressions can't be made safe by escaping, so the builder doesn't accept raw OData at all.

**Structured clauses and an allow-list.** The caller sends clauses such as `{ field: "sourceUri", op: "eq", value: "…" }`. The server checks the field against an allow-list that leaves out `status`, `effectiveDate` and `expiryDate`. It checks the operator per field, and writes each value as an OData literal with embedded quotes doubled. `in` uses `search.in(field, 'a|b', '|')` with an explicit delimiter. That makes a value containing a space or comma one value, and a value containing `|` is rejected. Functions such as `search.ismatch` (full-text search inside a filter) are never on the list: a caller who can inject one can match anything.

**The server owns the date and the parser.** The governance date comes from the server's clock, never from a request parameter, or a caller could ask "as of 2027" and see the draft overdraft rate. The builder also refuses unknown options (`asOf`, `includeDrafts`, `queryType`, `select`) instead of ignoring them, so a typo or a probe is visible in logs. Search text can't widen a filter: the filter decides which documents are candidates, and the text query only matches and ranks within them. The builder still fixes `queryType` and `select`, so the caller controls neither the parser nor the returned fields.

**A gate and a check.** Builders evolve. A last gate before the HTTP call (`isGoverned`) verifies that the filter is today's exact governance filter, or that filter followed only by `and (…)` groups that never close below its level. After the response, a hit-level check (`assertGovernedHits`) refuses the whole result if anything draft, retired, future or expired came back. That catches an index that has the wrong data or a field type that has drifted. Each layer is cheap. Together, they let a reviewer believe the claim.

**Failure modes.** An empty or missing caller filter must still give the full governance filter, never "no filter". A string filter that sneaks in must be an error, not silently dropped. Approval must use the field type the index actually has: `status eq 'approved'` for Northbank's string field, not `approved eq true`.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Create an Azure AI Search solution (filtering and sorting unit)](https://learn.microsoft.com/en-us/training/modules/create-azure-cognitive-search-solution/) · module · about 60 min · alongside this step. Practises filters and sorting on an index, with a search-solution exercise.
<!-- learn:end -->

## Check questions

```question
prompt: Why enforce the approved-only filter on the server rather than in the React client or in the system prompt?
answer: The client and the prompt are not trust boundaries. A request can be edited, and a model can ignore an instruction after the draft text is already in its context. Only the backend that calls Search can guarantee the filter on every query.
explanation: >-
  Enforcement belongs to the code that the user can't modify and that runs before retrieval. The prompt can still ask
  for approved content, but as a courtesy, not as the control.
source: handoff
```

```question
prompt: A teammate writes filter = `(${governance}) and (${callerFilter})`. Why is that not enough?
options:
  - A caller filter can close the parenthesis early and add `or (true)`, and because `and` binds tighter than `or`, everything matches
  - OData does not allow parentheses in filters
  - It is enough; parentheses always protect the governance clause
  - search.in cannot be combined with and
answer: A caller filter can close the parenthesis early and add `or (true)`, and because `and` binds tighter than `or`, everything matches
explanation: >-
  Expressions can't be escaped into safety. Accept structured clauses from an allow-list, write the OData yourself,
  and check the result with a gate before sending.
```

```question
prompt: Why must `approved eq true` and `status eq 'approved'` not be treated as interchangeable?
answer: They belong to two different schema designs (a Boolean field or a lifecycle string). A filter must match the real field type; on Northbank's Edm.String status field, `approved eq true` names a field that does not exist and the request fails.
explanation: >-
  Choose one design, make the field filterable, and write the expression that matches it. Step 2.3's validator checks
  this against the schema.
source: handoff
```

```question
prompt: "A caller sends { search: \"overdraft\", asOf: \"2027-06-01\" }. What should the server do, and why?"
answer: Refuse it. The governance date comes from the server's clock; accepting a caller's date would let anyone see answers that are not yet in force, such as the 2027 overdraft draft.
explanation: >-
  Rejecting unknown options, rather than ignoring them, also makes probing visible in logs and catches client bugs.
```

```question
prompt: The builder already applies the filter. Why also check every hit that comes back?
answer: Defence in depth. The hit check catches wrong data in the index (a draft marked approved by a broken loader, a date in the wrong format) or a builder change that slips past review, and it fails closed before any text reaches a model.
explanation: >-
  The filter is the control; the gate and the hit check make the claim verifiable. All three are cheap compared with
  one leaked draft answer.
```

## Hands-on

Implement in `index.ts`:

- `serverAsOf(now)`: the UTC date of the server's clock.
- `odataString(value)` and `clauseToOData(clause)`: allow-listed fields and operators, escaped values, and bounded `search.in` with the `|` delimiter.
- `governedQuery(input, now)`: accept only `search`, `filter` (structured clauses) and `top`, refuse raw OData, and put the governance filter first.
- `isGoverned(filter, asOf)`: the last gate, which catches the parenthesis break-out that plain concatenation allows.
- `assertGovernedHits(hits, asOf)` and `governedSearch(http, endpoint, index, request, now)`: refuse an ungoverned request before any network call, and refuse an ungoverned result after it.

The tests attempt filter injection, OData injection through values, empty and missing filters, `search.ismatch` as a field and as raw text, and caller-chosen dates. With Azure set up, the live test loads the corpus and searches for "draft overdraft 2027 Easy Saver rate". It checks that only governed hits come back.

## Recap and next

You can explain why enforcement belongs on the server, why string concatenation of filters is an injection risk, and how structured clauses, a server clock, a send gate and a hit check make the approved-only rule verifiable. **Next:** step 6.2 (Per-user security trimming) adds the second filter every query needs: what this particular user is allowed to see.
