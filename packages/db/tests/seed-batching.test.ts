import { describe, expect, it } from "vitest";
import { chunkArray, SEED_BATCH_CONFIG } from "../src/seed.js";

describe("seed batching strategy (offline unit tests)", () => {
  it("splits dataset-sized arrays into expected small atomic batches", () => {
    const restaurants = Array.from({ length: 120 }, (_, i) => i + 1);
    const dishes = Array.from({ length: 3000 }, (_, i) => i + 1);
    const intents = Array.from({ length: 40 }, (_, i) => i + 1);

    const rBatches = chunkArray(restaurants, SEED_BATCH_CONFIG.restaurantsBatchSize);
    const dBatches = chunkArray(dishes, SEED_BATCH_CONFIG.dishesBatchSize);
    const iBatches = chunkArray(intents, SEED_BATCH_CONFIG.intentsBatchSize);

    expect(rBatches).toHaveLength(6);
    expect(dBatches).toHaveLength(60);
    expect(iBatches).toHaveLength(2);
    expect(rBatches.flat()).toHaveLength(120);
    expect(dBatches.flat()).toHaveLength(3000);
    expect(iBatches.flat()).toHaveLength(40);
  });

  it("configures explicit transaction timeouts well above Prisma's 5s default", () => {
    expect(SEED_BATCH_CONFIG.transactionOptions.maxWait).toBeGreaterThanOrEqual(10_000);
    expect(SEED_BATCH_CONFIG.transactionOptions.timeout).toBeGreaterThanOrEqual(30_000);
  });

  it("rejects non-positive batch sizes", () => {
    expect(() => chunkArray([1, 2, 3], 0)).toThrow();
    expect(() => chunkArray([1, 2, 3], -5)).toThrow();
  });
});
