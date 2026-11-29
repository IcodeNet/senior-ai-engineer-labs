import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { governanceFilter, northbankIndex } from "./northbank.ts";
import {
  FRAUD_PLAYBOOK,
  GROUP_FIELD,
  GroupsOverageError,
  MAX_ACL_VALUES,
  MAX_GROUPS,
  PUBLIC_GROUP,
  aclDocuments,
  identityFromClaims,
  nativeQueryHeaders,
  permissionIndex,
  trimmedQuery,
  trimmingFilter,
  validateAclValues,
  validatePermissionIndex,
  visibleSources,
  withGroupIds,
} from "./index.ts";

const ASOF = "2026-11-28";
const customer = { userId: "u-1", groups: [] };
const fraud = { userId: "u-2", groups: ["grp-fraud-team"] };

describe("the security field", () => {
  test("groupIds is a filterable string collection that results never return", () => {
    const index = withGroupIds(northbankIndex(4));
    assert.deepEqual(index.fields.at(-1), GROUP_FIELD);
    assert.equal(GROUP_FIELD.type, "Collection(Edm.String)");
    assert.equal(GROUP_FIELD.filterable, true);
    assert.equal(GROUP_FIELD.retrievable, false);
    assert.equal(withGroupIds(index).fields.filter((f) => f.name === "groupIds").length, 1, "adding it twice keeps one field");
  });

  test("every chunk carries its source's groups, and public answers carry the public group", () => {
    const docs = aclDocuments();
    assert.ok(docs.filter((d) => d.sourceUri === FRAUD_PLAYBOOK.sourceUri).every((d) => d.groupIds.join() === "grp-fraud-team"));
    assert.ok(docs.filter((d) => /isa-allowance$/.test(d.sourceUri)).every((d) => d.groupIds.join() === PUBLIC_GROUP));
  });
});

describe("identity comes from the validated token", () => {
  test("groups are read from the groups claim, deduplicated, and missing groups mean none", () => {
    assert.deepEqual(identityFromClaims({ oid: "u-2", groups: ["grp-fraud-team", "grp-fraud-team"] }), fraud);
    assert.deepEqual(identityFromClaims({ oid: "u-1" }), customer);
    assert.throws(() => identityFromClaims({ groups: [] }), /no oid claim/);
  });

  test("an overage claim fails closed and says where the groups are", () => {
    assert.throws(() => identityFromClaims({ oid: "u", _claim_names: { groups: "src1" }, _claim_sources: { src1: { endpoint: "x" } } }), GroupsOverageError);
    assert.throws(() => identityFromClaims({ oid: "u", hasgroups: true }), /Microsoft Graph/);
  });

  test("a group id that could break out of search.in is refused", () => {
    for (const bad of ["a|public", "x' or true or 'y", "a,b", "a b", ""]) assert.throws(() => identityFromClaims({ oid: "u", groups: [bad] }), /invalid group id/);
  });
});

describe("the trimming filter", () => {
  test("no groups still trims, to public answers only", () => {
    assert.equal(trimmingFilter(customer), `groupIds/any(g: search.in(g, 'public', '|'))`);
    assert.deepEqual(visibleSources(customer, ASOF).some((u) => /staff|mortgage/.test(u)), false);
  });

  test("a member of the fraud team sees the playbook as well as the public answers", () => {
    assert.equal(trimmingFilter(fraud), `groupIds/any(g: search.in(g, 'public|grp-fraud-team', '|'))`);
    const seen = visibleSources(fraud, ASOF);
    assert.ok(seen.includes(FRAUD_PLAYBOOK.sourceUri));
    assert.ok(seen.some((u) => /overdraft-fees$/.test(u)));
  });

  test("trimming never brings back what governance removes", () => {
    const everything = { userId: "u-3", groups: ["grp-fraud-team", "grp-mortgage-customers"] };
    assert.ok(!visibleSources(everything, ASOF).some((u) => /2027|paper-statements/.test(u)));
  });

  test("a bad group id is refused by the filter itself, not only by the claims reader", () => {
    for (const bad of ["", "a,b", "o'brien", 'say"hi', "a|public", "a b", "g".repeat(65)])
      assert.throws(() => trimmingFilter({ userId: "u", groups: [bad] }), /invalid group id/, JSON.stringify(bad));
    assert.ok(trimmingFilter({ userId: "u", groups: ["g".repeat(64)] }).includes("g".repeat(64)), "64 characters is the limit");
    assert.throws(() => trimmingFilter({ userId: "u", groups: Array.from({ length: MAX_GROUPS + 1 }, (_, i) => `g${i}`) }), RangeError);
  });

  test("too many groups fails closed instead of silently dropping some", () => {
    const groups = Array.from({ length: MAX_GROUPS }, (_, i) => `g${i}`);
    assert.ok(trimmingFilter({ userId: "u", groups }).includes("g199"));
    assert.throws(() => trimmingFilter({ userId: "u", groups: [...groups, "one-more"] }), RangeError);
  });
});

describe("spoofed groups", () => {
  test("identity in the request body is refused, not merged", () => {
    for (const key of ["groups", "groupIds", "userId", "oid"])
      assert.throws(() => trimmedQuery({ search: "fraud escalation", [key]: ["grp-fraud-team"] }, customer, ASOF), /identity comes from the validated token/);
    assert.throws(() => trimmedQuery({ search: "x", filter: "true" }, customer, ASOF), /unknown query option: filter/);
  });

  test("the request is governed and trimmed with the server's identity", () => {
    const request = trimmedQuery({ search: "fraud escalation", top: 3 }, customer, ASOF);
    assert.deepEqual(request, {
      search: "fraud escalation",
      filter: `(${governanceFilter(ASOF)}) and (groupIds/any(g: search.in(g, 'public', '|')))`,
      select: "id,title,chunk,sourceUri,status",
      top: 3,
    });
    assert.ok(!request.select.includes("groupIds"));
    assert.throws(() => trimmedQuery({ search: " " }, customer, ASOF), /search text is required/);
  });
});

describe("native document-level permissions", () => {
  test("the permission index has one userIds and one groupIds field and filtering enabled", () => {
    const index = permissionIndex(northbankIndex(4));
    assert.equal(index.permissionFilterOption, "enabled");
    assert.deepEqual(validatePermissionIndex(index), []);
    assert.deepEqual(index.fields.filter((f) => f.permissionFilter).map((f) => f.permissionFilter), ["userIds", "groupIds"]);
  });

  test("the service's rules on permission fields are checked", () => {
    const index = permissionIndex(northbankIndex(4));
    const twice = { ...index, fields: [...index.fields, { name: "MoreGroups", type: "Collection(Edm.String)", filterable: true, permissionFilter: "groupIds" as const }] };
    assert.deepEqual(validatePermissionIndex(twice), ["only one groupIds field is allowed"]);
    const scope = { ...index, permissionFilterOption: "disabled" as const, fields: [{ name: "Scope", type: "Collection(Edm.String)", filterable: false, permissionFilter: "rbacScope" as const }] };
    assert.deepEqual(validatePermissionIndex(scope), ["permissionFilterOption must be enabled", "Scope must be Edm.String", "Scope must be filterable"]);
  });

  test("an ACL field holds at most 1,000 values per document", () => {
    const index = permissionIndex(northbankIndex(4));
    assert.deepEqual(validateAclValues({ GroupIds: Array(MAX_ACL_VALUES).fill("g") }, index), []);
    assert.deepEqual(validateAclValues({ GroupIds: Array(MAX_ACL_VALUES + 1).fill("g") }, index), [`GroupIds holds more than ${MAX_ACL_VALUES} values`]);
  });

  test("the user's token travels in its own header, and a missing token fails closed", () => {
    assert.deepEqual(nativeQueryHeaders("eyJ.user"), { "x-ms-query-source-authorization": "eyJ.user" });
    assert.throws(() => nativeQueryHeaders(undefined), /refusing to query/);
    assert.throws(() => nativeQueryHeaders(" "), /refusing to query/);
    assert.ok(!("x-ms-enable-elevated-read" in nativeQueryHeaders("t")));
  });
});
