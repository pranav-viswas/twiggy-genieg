import { isFishAllergenMetadataMissing } from "@twiggy/shared";
import { prisma } from "./index.js";

/**
 * Strictly read-only production database verification script.
 * Executes SELECT/read operations only — NEVER imports or calls seedDatabase()
 * and performs zero database writes.
 */
async function main() {
  const counts = {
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
        counts,
        uniqueIntentTemplates: uniqueTemplates.length,
        closedRestaurants: closedCount,
        spiceLevelZeroDishes: spiceZeroCount,
        r007Name: r007?.name ?? null,
        d0001RestaurantId: d0001?.restaurantId ?? null,
        intent6ContainsSpiceHouse7: intent6?.text.includes("Spice House 7") ?? false,
        fishDishesMissingAllergenCount: fishDishesMissingMeta.length,
        fishDishesWrongStatusCount: fishDishesNotUnknown.length,
      },
      null,
      2,
    ),
  );

  if (counts.restaurants !== 120) {
    throw new Error(`Expected 120 restaurants, got ${counts.restaurants}`);
  }
  if (counts.dishes !== 3000) {
    throw new Error(`Expected 3000 dishes, got ${counts.dishes}`);
  }
  if (counts.intents !== 40) {
    throw new Error(`Expected 40 eval intents, got ${counts.intents}`);
  }
  if (uniqueTemplates.length !== 13) {
    throw new Error(`Expected 13 unique intent templates, got ${uniqueTemplates.length}`);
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
    throw new Error(
      `Expected Intent 6 text to contain "Spice House 7", got ${JSON.stringify(intent6?.text)}`,
    );
  }
  if (spiceZeroCount === 0) {
    throw new Error("Expected at least one dish with spice_level = 0.");
  }
  if (fishDishesMissingMeta.length === 0) {
    throw new Error("Expected fish-named dishes missing 'fish' allergen to be present.");
  }
  if (fishDishesNotUnknown.length > 0) {
    throw new Error(
      `Expected every fish-named dish missing 'fish' allergen to have allergenInfoStatus === "UNKNOWN", found ${fishDishesNotUnknown.length} with another status.`,
    );
  }

  console.log("All read-only DB verification checks passed.");
}

main()
  .catch((err) => {
    console.error("Read-only verification failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
