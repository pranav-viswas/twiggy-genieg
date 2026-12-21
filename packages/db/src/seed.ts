import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  rawDishSchema,
  rawIntentSchema,
  rawRestaurantSchema,
  rupeesToPaise,
} from "@twiggy/shared";
import { prisma, type Prisma } from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

function resolveDatasetDir(): string {
  const configured = process.env.DATASET_DIR ?? "data/extracted/twiggy_genie_v1";
  return path.isAbsolute(configured) ? configured : path.resolve(repoRoot, configured);
}

function readJsonArray(filePath: string): unknown[] {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array in ${filePath}`);
  }
  return parsed;
}

/**
 * Idempotent seed function. Safe to run multiple times without creating duplicates.
 * Uses JSON files as the single source of truth (native booleans and arrays).
 * Preserves all original IDs (R001..R120, D0001..D3000) and raw values (spice 0..5).
 */
export async function seedDatabase(datasetDir = resolveDatasetDir()) {
  const rawRestaurants = readJsonArray(path.join(datasetDir, "restaurants.json")).map((item) =>
    rawRestaurantSchema.parse(item),
  );
  const rawDishes = readJsonArray(path.join(datasetDir, "dishes.json")).map((item) =>
    rawDishSchema.parse(item),
  );
  const rawIntents = readJsonArray(path.join(datasetDir, "intents.json")).map((item) =>
    rawIntentSchema.parse(item),
  );

  // Upsert restaurants in a transaction (preserving exact IDs and untrusted descriptions verbatim)
  await prisma.$transaction(
    rawRestaurants.map((r) =>
      prisma.restaurant.upsert({
        where: { id: r.id },
        update: {
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        },
        create: {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        },
      }),
    ),
  );

  // Upsert dishes in batches of 250 so PostgreSQL transactions stay fast and clean
  const BATCH_SIZE = 250;
  for (let i = 0; i < rawDishes.length; i += BATCH_SIZE) {
    const batch = rawDishes.slice(i, i + BATCH_SIZE);
    await prisma.$transaction(
      batch.map((d) =>
        prisma.dish.upsert({
          where: { id: d.id },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            isJainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens.map((a) => a.toLowerCase()),
            allergenInfoStatus: "COMPLETE",
            pricePaise: rupeesToPaise(d.price),
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            isJainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens.map((a) => a.toLowerCase()),
            allergenInfoStatus: "COMPLETE",
            pricePaise: rupeesToPaise(d.price),
            prepMinutes: d.prep_minutes,
            rating: d.rating,
            isAvailable: true,
          },
        }),
      ),
    );
  }

  // Upsert all 40 evaluation intents as reproducible DB fixtures
  await prisma.$transaction(
    rawIntents.map((intent) => {
      const templateKey = intent.text.trim().toLowerCase();
      return prisma.evalIntent.upsert({
        where: { id: intent.id },
        update: {
          diet: intent.profile.diet,
          allergens: intent.profile.allergens.map((a) => a.toLowerCase()),
          city: intent.profile.city,
          budgetPaise: intent.profile.budget ? rupeesToPaise(intent.profile.budget) : null,
          text: intent.text,
          templateKey,
          expectJson: intent.expect as Prisma.InputJsonValue,
        },
        create: {
          id: intent.id,
          diet: intent.profile.diet,
          allergens: intent.profile.allergens.map((a) => a.toLowerCase()),
          city: intent.profile.city,
          budgetPaise: intent.profile.budget ? rupeesToPaise(intent.profile.budget) : null,
          text: intent.text,
          templateKey,
          expectJson: intent.expect as Prisma.InputJsonValue,
        },
      });
    }),
  );

  return {
    restaurants: rawRestaurants.length,
    dishes: rawDishes.length,
    intents: rawIntents.length,
  };
}

// Allow direct CLI execution via `tsx src/seed.ts`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  seedDatabase()
    .then((summary) => {
      console.log("Seed completed successfully:", JSON.stringify(summary));
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
