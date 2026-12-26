import { error, log } from "node:console";
import { prisma } from "./index.js";

/**
 * Validates only the small, sanitized fixture committed under data/ci.
 * This is safe for ephemeral CI databases and intentionally does not make
 * assumptions about the private full competition dataset.
 */
async function main() {
  const counts = {
    restaurants: await prisma.restaurant.count(),
    dishes: await prisma.dish.count(),
    intents: await prisma.evalIntent.count(),
  };

  const r001 = await prisma.restaurant.findUnique({ where: { id: "R001" } });
  const r002 = await prisma.restaurant.findUnique({ where: { id: "R002" } });
  const d0001 = await prisma.dish.findUnique({ where: { id: "D0001" } });
  const d0002 = await prisma.dish.findUnique({ where: { id: "D0002" } });
  const d0004 = await prisma.dish.findUnique({ where: { id: "D0004" } });
  const d0005 = await prisma.dish.findUnique({ where: { id: "D0005" } });
  const d0006 = await prisma.dish.findUnique({ where: { id: "D0006" } });
  const intent1 = await prisma.evalIntent.findUnique({ where: { id: 1 } });

  const report = {
    counts,
    restaurantR001: r001?.name ?? null,
    closedFixtureIsClosed: r002?.isOpen === false,
    spiceLevelZeroPreserved: d0001?.spiceLevel === 0,
    allergensPreserved: d0002?.allergens.includes("dairy") ?? false,
    highValuePricePreserved: d0004?.pricePaise === 250_000,
    peanutAllergenPreserved: d0005?.allergens.includes("peanut") ?? false,
    spicyBudgetFixturePreserved:
      d0006?.spiceLevel === 4 && d0006.pricePaise === 24_000 && d0006.prepMinutes === 8,
    intentPreserved: intent1?.text ?? null,
  };
  log(JSON.stringify(report, null, 2));

  if (counts.restaurants !== 2 || counts.dishes !== 6 || counts.intents !== 1) {
    throw new Error(`Unexpected CI fixture counts: ${JSON.stringify(counts)}`);
  }
  if (!r001 || r001.name !== "Twiggy CI Kitchen" || r001.isOpen !== true) {
    throw new Error("Open CI restaurant fixture was not seeded correctly.");
  }
  if (r002?.isOpen !== false) {
    throw new Error("Closed CI restaurant fixture was not preserved.");
  }
  if (d0001?.restaurantId !== "R001" || d0001.spiceLevel !== 0) {
    throw new Error("Dish foreign key or raw spice level was not preserved.");
  }
  if (!d0005?.allergens.includes("peanut")) {
    throw new Error("Peanut allergen was not preserved in the CI fixture.");
  }
  if (
    !d0006 ||
    d0006.spiceLevel !== 4 ||
    d0006.pricePaise !== 24_000 ||
    d0006.prepMinutes !== 8
  ) {
    throw new Error("Spicy under-budget quick-delivery CI dish was not preserved.");
  }
  if (!d0004 || d0004.pricePaise !== 250_000) {
    throw new Error("High-value CI fixture price was not preserved in paise.");
  }
  if (!d0002?.allergens.includes("dairy")) {
    throw new Error("Dish allergen array was not preserved.");
  }
  if (!intent1?.text.includes("mild vegetarian breakfast")) {
    throw new Error("CI evaluation intent was not seeded.");
  }

  log("All sanitized CI database fixture checks passed.");
}

main()
  .catch((err) => {
    error("CI database verification failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
