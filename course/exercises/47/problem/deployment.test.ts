import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { chooseDeploymentType } from "./index.ts";

describe("choosing a deployment type", () => {
  test("bursty traffic with no residency rule gets Global Standard, pay-per-token, processed in any region", () => {
    assert.deepEqual(chooseDeploymentType({ residency: "none", pattern: "bursty" }), { sku: "GlobalStandard", billing: "pay-per-token", processing: "any Azure region" });
  });

  test("a residency requirement keeps bursty traffic on a standard type inside the data zone or the geography", () => {
    assert.equal(chooseDeploymentType({ residency: "dataZone", pattern: "bursty" }).sku, "DataZoneStandard");
    assert.deepEqual(chooseDeploymentType({ residency: "geography", pattern: "bursty" }), { sku: "Standard", billing: "pay-per-token", processing: "within the Azure geography" });
  });

  test("steady high volume gets provisioned throughput, billed per PTU per hour, in the required location", () => {
    assert.deepEqual(chooseDeploymentType({ residency: "none", pattern: "steady-high-volume" }), { sku: "GlobalProvisionedManaged", billing: "PTU per hour", processing: "any Azure region" });
    assert.equal(chooseDeploymentType({ residency: "dataZone", pattern: "steady-high-volume" }).sku, "DataZoneProvisionedManaged");
    assert.equal(chooseDeploymentType({ residency: "geography", pattern: "steady-high-volume" }).sku, "ProvisionedManaged");
  });

  test("a low-latency-variance requirement moves bursty traffic to provisioned", () => {
    assert.equal(chooseDeploymentType({ residency: "dataZone", pattern: "bursty", lowLatencyVariance: true }).sku, "DataZoneProvisionedManaged");
  });

  test("asynchronous jobs get batch at the batch discount, global or in the data zone", () => {
    assert.deepEqual(chooseDeploymentType({ residency: "none", pattern: "async-batch" }), { sku: "GlobalBatch", billing: "batch discount", processing: "any Azure region" });
    assert.equal(chooseDeploymentType({ residency: "dataZone", pattern: "async-batch" }).sku, "DataZoneBatch");
  });

  test("impossible combinations and unknown inputs are refused", () => {
    assert.throws(() => chooseDeploymentType({ residency: "geography", pattern: "async-batch" }), /no single-geography option/);
    assert.throws(() => chooseDeploymentType({ residency: "none", pattern: "async-batch", lowLatencyVariance: true }), /no real-time SLA/);
    assert.throws(() => chooseDeploymentType({ residency: "none", pattern: "spiky" as never }), /unknown traffic pattern/);
    assert.throws(() => chooseDeploymentType({ residency: "moon" as never, pattern: "bursty" }), /unknown residency/);
    for (const name of ["constructor", "__proto__", "toString"]) {
      assert.throws(() => chooseDeploymentType({ residency: name as never, pattern: "bursty" }), /unknown residency/, name);
    }
  });
});
