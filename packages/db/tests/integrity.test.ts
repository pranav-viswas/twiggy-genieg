import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/index.js";
import { seedDatabase } from "../src/seed.js";

const shouldRunFullDatasetIntegration =
  process.env.RUN_FULL_DATASET_TESTS === "true" && Boolean(process.env.DATABASE_URL);

describe.skipIf(!shouldRunFullDatasetIntegration)("Database integrity & seed repeatability (Phase 1)", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("seeds twice idempotently with exact expected counts", async () => {
    await seedDatabase();
    const first = {
      restaurants: await prisma.restaurant.count(),
      dishes: await prisma.dish.count(),
      intents: await prisma.evalIntent.count(),
    };

    await seedDatabase();
    const second = {
      restaurants: await prisma.restaurant.count(),
      dishes: await prisma.dish.count(),
      intents: await prisma.evalIntent.count(),
    };

    expect(first).toEqual({ restaurants: 120, dishes: 3000, intents: 40 });
    expect(second).toEqual(first);
  });

  it("preserves original dataset IDs, closed status, and spice_level 0", async () => {
    const r001 = await prisma.restaurant.findUnique({ where: { id: "R001" } });
    const r007 = await prisma.restaurant.findUnique({ where: { id: "R007" } });
    const d0001 = await prisma.dish.findUnique({ where: { id: "D0001" } });
    const closedCount = await prisma.restaurant.count({ where: { isOpen: false } });
    const spiceZeroCount = await prisma.dish.count({ where: { spiceLevel: 0 } });

    expect(r001).not.toBeNull();
    expect(r007?.name).toBe("Dosa Junction 7");
    expect(d0001?.restaurantId).toBe("R001");
    expect(closedCount).toBe(9);
    expect(spiceZeroCount).toBeGreaterThan(0);
  });

  it("loads all 40 intents across 13 unique templates", async () => {
    const templates = await prisma.evalIntent.groupBy({ by: ["templateKey"] });
    const intent6 = await prisma.evalIntent.findUnique({ where: { id: 6 } });

    expect(templates).toHaveLength(13);
    expect(intent6?.text).toContain("Spice House 7");
  });

  it("preserves raw empty allergens on Fish Fry and marks allergenInfoStatus UNKNOWN", async () => {
    const fishFryDishes = await prisma.dish.findMany({
      where: { name: { contains: "Fish Fry", mode: "insensitive" } },
      take: 10,
    });
    expect(fishFryDishes.length).toBeGreaterThan(0);
    for (const dish of fishFryDishes) {
      expect(dish.allergens).not.toContain("fish");
      expect(dish.allergenInfoStatus).toBe("UNKNOWN");
    }
  });
});
