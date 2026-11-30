# Semantic caching with invalidation and safety

> **Cost notice.** This step is offline: it uses deterministic fakes, makes no Azure or model calls and costs nothing.

## Concept

Hundreds of staff ask the same policy questions in slightly different words. A **semantic cache** embeds the question and returns a stored answer when a new question is close enough, saving a full retrieve-and-generate round trip — often the biggest single cut in cost and P95 latency (Module 11).

Why a senior engineer cares: a cache sits after governance and trimming, so it can undo them. Every hit must still respect step A2.1's access rules and Module 6's governance, and invalidation must follow document versions.

## Theory

It is also an easy way to build a data leak or serve wrong answers. A safe cache has:

- **A security scope in the key, and re-authorization on every hit.** An answer is only reusable by someone who could have produced it. The key partitions by tenant, permission groups, **clearance** (step A2.1, Tenant isolation and document ACLs), model and prompt version — but step A2.1 (Tenant isolation and document ACLs) also grants documents to **individual users**, and two colleagues with identical groups and clearance can still differ there. So a hit is only served after checking that the requesting user can read **every cited source** (step A2.1's `canRead`); otherwise it is a miss for them (and stays cached for those who can). Without this, an answer grounded in a document shared with one person is served to the whole team.
- **A similarity threshold**, tuned on labelled pairs. Too low and "Can I fly business class?" returns the answer to "Can I expense business class?"; too high and the hit rate is near zero. Exact matches after normalisation always hit.
- **Expiry (TTL)** as a backstop, and **invalidation** on change: each entry records the document IDs and versions it cited; a new version, a deletion or a revocation makes the entry stale.
- **Things you never store**: answers that depend on the user (their limits, their accounts), answers without sources (abstentions, ungrounded text), and questions or answers that contain PII — raw or as step A2.2 (PII detection and redaction) placeholders. The cache keeps a **hash** of the normalised question for exact matches, not its text. The embedding stays, and embeddings can be partly inverted, so treat the cache store as sensitive data with its own retention.

The embedding in the tests is a toy concept counter so the arithmetic is visible; in production you would reuse the query embedding you already compute for vector search.

**In production.** Tune the threshold on labelled question pairs and report the wrong-hit rate, cap entries per scope with LRU eviction, subscribe to index updates to invalidate automatically, and cache retrieval results separately from generated answers.

<!-- learn:start (generated from lab.json by npm run learn:write) -->
> [!TIP]
> **Learn alongside.** Microsoft Learn material for this step:
>
> - [Enable semantic caching for LLM APIs in Azure API Management](https://learn.microsoft.com/en-us/azure/api-management/azure-openai-enable-semantic-caching) · how-to · about 25 min · alongside this step. The gateway's semantic cache lookup and store policies, with vary-by partitioning and a tunable score threshold.
<!-- learn:end -->

## Check questions

```question
prompt: "After launching a semantic cache, a compliance review finds a user received an answer citing a document their group can't access. What went wrong, and how do you redesign the cache?"
answer: "The key or the hit check didn't capture permissions. Scope the key by tenant, groups, clearance, model and prompt version, and re-authorize every cited source for the requesting user on each hit. Invalidate on ACL and version changes, and measure the wrong-hit rate as well as the hit rate."
explanation: >-
  Identical groups don't mean identical access when documents are granted to individual users.
```

```question
prompt: "Which answer must never be cached?"
options:
  - "A cited policy answer"
  - "An abstention or an answer that depends on the user's own accounts"
  - "An answer from yesterday"
  - "A short answer"
answer: "An abstention or an answer that depends on the user's own accounts"
explanation: >-
  Also never store questions or answers containing PII, raw or as placeholders.
```

```question
prompt: "Why is the cache store sensitive data even though it keeps only a hash of the question?"
answer: "It keeps embeddings for similarity, and embeddings can be partly inverted. It also holds answers grounded in governed content. Give it its own access control and retention."
explanation: >-
  Every copy of derived data is a new place to govern.
```

## Hands-on

Implement in `index.ts`:

- `normalizeQuestion(q)` — lower-case, collapse whitespace, trim, strip trailing `?`, `!` and `.` characters (then trim again).
- `scopeKey(scope)` — `tenantId|groups sorted and joined with ","|clearance|model|promptVersion`.
- `cosine(a, b)` — dot product over the product of norms; `0` when either norm is 0; `RangeError` when lengths differ.
- `SemanticCache.set(scope, question, answer, { personalised })` — refuse with reason `"personalised"`, `"ungrounded"` (no sources) or `"contains-pii"` (`containsPii`, given, is true for the question or the answer text); otherwise store `{ questionHash: hashQuestion(normalised), vector: embed(normalised), answer, storedAt: now() }` in the scope, replacing any entry with the same hash. `hashQuestion` and `entriesFor` are given.
- `SemanticCache.get(scope, question, canRead)` — among entries in the **same scope**, pick the best similarity (an entry with the same question hash scores 1, otherwise cosine of embeddings). Below `threshold` → `{ hit: false, reason: "miss" }`. If `now() − storedAt ≥ ttlMs` remove it and return `"expired"`; if any cited source's `currentVersion(id)` differs from the stored version (including `undefined`) remove it and return `"stale"`; if `canRead(id)` is false for any cited source return `"forbidden"` **without** removing the entry (log the reason internally, but return a plain miss at the API boundary: telling a user "forbidden" reveals that a colleague asked this question); otherwise `{ hit: true, answer, similarity }`.
- `SemanticCache.invalidateDocument(docId)` — remove every entry, in every scope, that cites `docId`; return the number removed.

## Recap and next

You can build a semantic cache with a security-scoped key, re-authorization on hits, a tuned threshold, version-based invalidation and a list of things never stored. **Next:** step A2.7 (Observability: traces, token attributes and safe logs) makes every request traceable without leaking what it contained.
