# Per-user security trimming

> **Cost notice.** This step is offline: it makes no Azure calls and costs nothing.

## Concept

Governance answers "may anyone see this?". Security trimming answers "may *this user* see this?". Northbank's FAQ is mostly public. The mortgage answer is for mortgage customers, though, and the fraud-escalation playbook is for the fraud team only. Both are approved and in date, so step 6.1's filter lets them through. A second filter, built from the caller's identity on the server, removes them for everyone else:

```text
 validated token ──► identity { oid, groups } ──► (governance) and (groupIds/any(g: search.in(g, 'public|grp-…', '|')))
 (signature, aud,      groups claim only;          ▲
  issuer, expiry)      overage → Microsoft Graph   └─ request body groups: refused
```

Why a senior engineer cares: a RAG system that retrieves a document the user can't open has leaked it, even if the answer only paraphrases it. Trimming belongs in retrieval, before any text reaches a model.

## Theory

**The classic pattern: security filters.** Add a `Collection(Edm.String)` field (here `groupIds`) that is `filterable` and not `retrievable`. At load time, stamp each chunk with the groups that may see its source, plus `public` for open answers. At query time, the server reads the user's groups and adds `groupIds/any(g: search.in(g, 'public|grp-a|grp-b', '|'))`. `search.in` counts as a single filter clause and stays fast with hundreds of values, where a long chain of `or` comparisons would hit the filter-size limit and slow down. Microsoft is explicit that the principal is "just a string": Search doesn't authenticate it. The application must authenticate the user, obtain trusted group values, apply the filter to every query and prevent bypasses. `retrievable: false` only hides the field from results. It isn't field-level security.

**Where the groups come from.** The groups come only from an access token the server has validated, in its `groups` claim, never from the request body or a header that the client fills in. That's the spoofing defence, and the builder *refuses* a body that carries `groups` rather than quietly ignoring it. Microsoft Entra ID puts at most 200 group ids in a JWT. Beyond that, the token carries an **overage** claim (`_claim_names` / `hasgroups`) and no list, and the server must resolve membership from Microsoft Graph. Treat overage as a failure that stops the query, never as "no groups". The same applies to an unexpectedly large list: fail closed, don't truncate. Validate group ids as opaque identifiers too. A "group" containing `|` or a quote could otherwise add values to `search.in`.

**No groups.** A user with no groups still gets the trimming filter, reduced to `public`. The filter is never dropped. Dropping it is the classic bug that shows everything to the least privileged user.

**Native document-level permissions.** Azure AI Search can also store ACLs and enforce them itself. You mark fields with `permissionFilter` (`userIds` and `groupIds` on `Collection(Edm.String)` fields, `rbacScope` on an `Edm.String` field; at most one of each) and set the index's `permissionFilterOption` to `enabled`. Queries then send the signed-in user's own token in `x-ms-query-source-authorization`, next to the app's token in `Authorization`. The service resolves the user's groups (on-behalf-of) and appends the security filter itself. If the user token is missing, ACL-protected content isn't returned. Microsoft's guidance is to fail the request safely: never retry without the token, or with **elevated read** (`x-ms-enable-elevated-read`, which ignores permissions for debugging and needs Search Index Data Contributor). Each `userIds` or `groupIds` field holds at most 1,000 values per document.

**Status (checked on Microsoft Learn, November 2026).** With REST API `2026-10-01`, the ACL/RBAC schema, push ingestion and query-time enforcement are **generally available**. So are ADLS Gen2 ACLs and RBAC scopes, Blob container RBAC scopes and SharePoint ACLs. Push ACL ingestion is generally available in `2026-10-01` too; check each source's article for its own requirements before you build. **Microsoft Purview sensitivity labels** and **OneLake** source permissions are **preview**. Permission refresh isn't instant revocation: the index reflects the ACLs last ingested. Native permissions also need a supported source or the push API, and they need standard parsing, so the `jsonArray` indexer of step 3.4 (Pull from Blob storage with an indexer) doesn't qualify. That's why this course teaches both patterns.

**Relevance is unchanged.** Trimming limits what is returned and counted, but BM25 statistics come from the whole index. Scores are the same with or without a trimming filter.

## Check questions

```question
prompt: "A React client sends { search, groups: [\"grp-fraud-team\"] } so the API \"knows\" the user's groups. What is wrong?"
answer: The client controls that list, so anyone can claim any group. Groups must come from a token the server has validated (the groups claim or Microsoft Graph), and the server should refuse identity fields in the body.
explanation: >-
  Security filters authenticate nothing on their own: the string in the filter is only as trustworthy as where it came
  from.
```

```question
prompt: A user is in 350 groups. Their access token has no groups claim. What should the API do?
options:
  - Treat it as an overage, resolve the membership from Microsoft Graph, and fail closed if that is not possible
  - Query with no trimming filter, since there are no groups to trim on
  - Use only the public group and continue silently
  - Ask the user to type their groups
answer: Treat it as an overage, resolve the membership from Microsoft Graph, and fail closed if that is not possible
explanation: >-
  Microsoft Entra ID emits at most 200 group ids in a JWT and signals overage instead. Silently using "public" gives
  wrong, confusing results; dropping the filter leaks.
```

```question
prompt: "Why use groupIds/any(g: search.in(g, '…', '|')) instead of groupIds/any(g: g eq 'a') or … for each group?"
answer: search.in counts as one clause and stays fast with hundreds of values; a long disjunction runs into the filter-size limit and can add seconds of latency.
explanation: >-
  The explicit '|' delimiter also means a space or comma inside a value never splits it. Validate the ids anyway, so
  that no value can contain the delimiter.
```

```question
prompt: Your index is fed by a jsonArray Blob indexer. Can you switch to native document-level permissions by adding permissionFilter fields?
answer: Not with that indexer. Native permission ingestion needs a supported source with standard parsing (or the push API with your own ACL values); jsonArray parsing is not supported, so this index keeps the security-filter pattern or loads ACLs by push.
explanation: >-
  Check each source's article: the overview lists which sources and parsing modes support permission ingestion, and
  which parts are preview.
```

```question
prompt: A permission-filtered query fails because the user's token was rejected. A teammate proposes retrying with x-ms-enable-elevated-read. Why not?
answer: Elevated read returns documents regardless of permissions; it is a debugging tool for a privileged role. Retrying with it, or without the user token, turns an authentication error into a data leak.
explanation: >-
  Microsoft's guidance is explicit: fail the application request safely. Retry with a fresh token only.
```

## Hands-on

`withGroupIds`, the staff-only `FRAUD_PLAYBOOK` and `aclDocuments` are provided. Implement in `index.ts`:

- `identityFromClaims(claims)`: oid and groups from validated token claims; overage raises `GroupsOverageError`, and unsafe group ids are refused.
- `trimmingFilter(identity)` and `trimmedQuery(input, identity, asOf)`: public plus the user's groups through `search.in`, combined with governance; too many groups fails closed; identity in the body is refused.
- `visibleSources(identity, asOf)`: a local model of the filter. It proves that a customer never sees the playbook and that nobody sees a draft.
- `validatePermissionIndex`, `validateAclValues` and `nativeQueryHeaders`: the native pattern's schema rules, its 1,000-value limit and its fail-closed user-token header.

The tests cover no groups, too many groups, overage claims, spoofed groups in the body, and group ids that try to break out of `search.in`.

## Recap and next

You can build per-user trimming with a group-ids field and `search.in`, take identity only from a validated token, handle overage and empty groups without leaking, and explain when Azure AI Search's native document-level permissions apply and what is preview. **Next:** step 6.3 (Keyless access and least privilege) secures the calls themselves: keyless access, data-plane roles and least privilege.

## Further reading

- [Security filters for trimming results](https://learn.microsoft.com/en-us/azure/search/search-security-trimming-for-azure-search)
- [Document-level access control overview (status per source)](https://learn.microsoft.com/en-us/azure/search/search-document-level-access-overview)
- [Query-time ACL and RBAC enforcement](https://learn.microsoft.com/en-us/azure/search/search-query-access-control-rbac-enforcement)
- [Index ACLs and RBAC scopes with the push API](https://learn.microsoft.com/en-us/azure/search/search-index-access-control-lists-and-rbac-push-api)
- [OData search.in function](https://learn.microsoft.com/en-us/azure/search/search-query-odata-search-in-function)
- [Access token claims: the groups overage claim](https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference)
