# Tenant isolation and document ACLs

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

Advanced A2 hardens the RAG service from the foundation modules (governed retrieval, grounded answers, evaluation) for production. The first rule: **a model can only leak what retrieval gave it.** If a credit analyst at one bank can retrieve another bank's documents, no prompt will stop the answer from containing them. Authorization belongs in the backend, never in the prompt.

Why a senior engineer cares: this is Module 6 at multi-tenant scale. Step 6.2 (Per-user security trimming) trims by group with `search.in` from validated claims, and step 6.1 (Approved-only and in-date, enforced on the server) checks every hit. Here you add tenants, user grants and clearance, and keep both layers.

## Theory

In a multi-tenant assistant every document carries:

- `tenantId` — the customer it belongs to; a mismatch is always a deny;
- an **ACL** — the users and groups allowed to read it (synced from the source system's permissions);
- a **classification** — `public` < `internal` < `confidential` < `restricted`, compared with the principal's clearance.

**Deny by default**: a document with no ACL is readable by nobody, not everybody, and a classification your code does not recognise is treated as unreadable, not as unclassified. A sync bug that drops ACLs then hides documents instead of publishing them.

Apply the rules twice (defence in depth, as Module 6 does in steps 6.1 and 6.2):

1. **In the search filter**, so the index never returns what the user cannot read — and ranking, counts and facets do not leak either. In Azure AI Search this is an OData `$filter` over collection fields such as `aclGroups/any(g: g eq 'treasury')`.
2. **In code, on the results**, so a stale index, a missing filter or a provider bug is caught and audited before anything reaches the prompt.

Values in the filter come from the identity token, but still escape them: in OData a single quote is doubled (`o'neil` → `'o''neil'`).

All tenants, users and documents here are synthetic.

**In production.** Large groups make filters long; Azure AI Search's `search.in(field, 'a,b,c')` is faster for many values. Consider how to handle ACL changes between indexing runs (security trimming at query time from the source system), and how per-tenant indexes compare with a shared index plus filters for isolation, cost and noisy neighbours.

## Check questions

```question
prompt: "A customer reports that the assistant summarised a document from another business unit. How do you find the cause, contain it, and prove it can't happen again?"
answer: "Check where authorization is enforced: the search filter and the result check. Look at ACL sync lag and caches (step A2.6, Semantic caching with invalidation and safety), and use the logs of retrieved and dropped document ids to find the path. Contain it by fixing the filter or purging the cache, then add a regression test for every tenant boundary."
explanation: >-
  If retrieval never returns the document, the model can't leak it. Prove it with tests at the boundary, not with a prompt.
source: handoff
```

```question
prompt: "A document arrives with no ACL after a sync bug. Who can read it?"
options:
  - "Everyone in the tenant"
  - "Nobody: deny by default"
  - "Only administrators"
  - "Whoever the model decides"
answer: "Nobody: deny by default"
explanation: >-
  Deny by default turns a sync bug into hidden documents instead of published ones. An unknown classification is unreadable for the same reason.
```

```question
prompt: "Why check results in code when the search filter already excludes unreadable documents?"
answer: "A stale index, a missing filter or a provider bug can still return something. The code check catches and audits it before it reaches the prompt."
explanation: >-
  Defence in depth: the filter keeps ranking, counts and facets clean, and the check is the last gate.
```

## Hands-on

Implement in `index.ts`:

- `canRead(principal, doc)` — checks in this order: tenant mismatch (or empty tenant) → `{ allow: false, reason: "tenant" }`; no users **and** no groups in the ACL → `"no-acl"`; principal not in `acl.users` (an empty user ID matches nothing) and none of their groups in `acl.groups` → `"not-listed"`; classification above clearance, **or either level not exactly one of the four known names** (`"Restricted"`, `"secret"`) → `"clearance"`; otherwise `{ allow: true }`. Unknown values come from sync bugs and must never grant access; `rank` is given.
- `buildSecurityFilter(principal)` — exactly `tenantId eq '<tenant>' and (<grants>) and (<levels>)`, where grants are `aclUsers/any(u: u eq '<user>')` followed by `aclGroups/any(g: g eq '<group>')` for each group in sorted order, joined with ` or `, and levels are `classification eq '<level>'` for every level at or below the clearance, lowest first, joined with ` or `. Double single quotes in every value. Throw if the principal has no tenant, no user ID or an unknown clearance.
- `authorizeResults(principal, docs)` → `{ allowed, denied }`, keeping input order; `denied` holds `{ id, reason }`.

## Recap and next

You can enforce tenant, ACL and clearance rules deny-by-default, in the search filter and again in code, with escaped OData values. **Next:** step A2.2 (PII detection and redaction) keeps personal data out of prompts and logs.
