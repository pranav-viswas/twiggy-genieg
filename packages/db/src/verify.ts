import { isFishAllergenMetadataMissing } from "@twiggy/shared";
import { prisma } from "./index.js";
import { seedDatabase } from "./seed.js";

/**
 * Automated Phase 1 database verification script (Node.js cross-platform).
 * Verifies: exact counts, seed idempotency (runs twice), IDs preserved, spice_level 0..5,
 * closed restaurants, Fish Fry raw allergen preservation, intent #6 mismatch presence.
 */
async function main() {
  console.log("Running seed (pass 1)...");
  await seedDatabase();
  const firstCounts = {
    restaurants: await prisma.restaurant.count(),
    dishes: await prisma.dish.count(),
    intents: await prisma.evalIntent.count(),
  };

  console.log("Running seed (pass 2 — repeatability check)...");
  await seedDatabase();
  const secondCounts = {
    restaurants: await prisma.restaurant.count(),
    dishes: await prisma.dish.count(),
    intents: await prisma.evalIntent.count(),
  };

  const uniqueTemplates = await prisma.evalIntent.groupBy({ by: ["templateKey"] });
  const closedCount = await prisma.restaurant.count({ where: { isOpen: false } });
  const spiceZeroCount = await prisma.dish.count({ where: { spiceLevel: 0 } });
  const r007 = await prisma.restaurant.findUnique({ where: { id: "R007" } });
  const d0001 = await prisma.dish.findUnique({ where: { id: "D0001" } });
  const intent6 = await prisma.evalIntent.findUnique({ where: { id: 6 } });
  const allDishes = await prisma.dish.findMany({
    select: { id: true, name: true, allergens: true, allergenInfoStatus: true },
  });
  const fishDishesMissingMeta = allDishes.filter((d) =>
    isFishAllergenMetadataMissing(d.name, d.allergens),
  );
  const fishDishesNotUnknown = fishDishesMissingMeta.filter(
    (d) => d.allergenInfoStatus !== "UNKNOWN",
  );

  console.log(
    JSON.stringify(
      {
        firstCounts,
        secondCounts,
        uniqueIntentTemplates: uniqueTemplates.length,
        closedRestaurants: closedCount,
        spiceLevelZeroDishes: spiceZeroCount,
        r007Name: r007?.name,
        d0001Name: d0001?.name,
        d0001RestaurantId: d0001?.restaurantId,
        intent6ContainsSpiceHouse7: intent6?.text.includes("Spice House 7") ?? false,
        fishDishesMissingAllergenCount: fishDishesMissingMeta.length,
        fishDishesWrongStatusCount: fishDishesNotUnknown.length,
      },
      null,
      2,
    ),
  );

  if (secondCounts.restaurants !== 120 || secondCounts.dishes !== 3000 || secondCounts.intents !== 40) {
    throw new Error(`Unexpected DB counts: ${JSON.stringify(secondCounts)}`);
  }
  if (
    firstCounts.restaurants !== secondCounts.restaurants ||
    firstCounts.dishes !== secondCounts.dishes ||
    firstCounts.intents !== secondCounts.intents
  ) {
    throw new Error("Seed repeatability failed — counts changed on second run.");
  }
  if (uniqueTemplates.length !== 13) {
    throw new Error(`Expected 13 unique intent templates, got ${uniqueTemplates.length}`);
  }
  if (spiceZeroCount === 0) {
    throw new Error("Expected spice_level = 0 dishes to be preserved verbatim.");
  }
  if (closedCount !== 9) {
    throw new Error(`Expected exactly 9 closed restaurants, got ${closedCount}`);
  }
  if (r007?.name !== "Dosa Junction 7") {
    throw new Error(`Expected R007 name to be "Dosa Junction 7", got ${JSON.stringify(r007?.name)}`);
  }
  if (d0001?.restaurantId !== "R001") {
    throw new Error(`Expected D0001 to belong to R001, got ${JSON.stringify(d0001?.restaurantId)}`);
  }
  if (!intent6?.text.includes("Spice House 7")) {
    throw new Error(`Expected Intent 6 text to contain "Spice House 7", got ${JSON.stringify(intent6?.text)}`);
  }
  if (fishDishesMissingMeta.length === 0) {
    throw new Error("Expected fish-named dishes missing 'fish' allergen to be present in dataset.");
  }
  if (fishDishesNotUnknown.length > 0) {
    throw new Error(
      `Expected all fish-named dishes missing 'fish' allergen to have allergenInfoStatus === "UNKNOWN", found ${fishDishesNotUnknown.length} with another status.`,
    );
  }

  console.log("All Phase 1 DB verification checks passed.");
}

main()
  .catch((err) => {
    console.error("Verification failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
