import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  inferAllergenInfoStatus,
  rawDishSchema,
  rawIntentSchema,
  rawRestaurantSchema,
  rupeesToPaise,
} from "@twiggy/shared";
import { prisma, type Prisma } from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

/**
 * Safe batch sizes & explicit Prisma 7 transaction timeouts for remote Postgres (Neon).
 * Small atomic batches avoid Prisma's 5,000 ms default transaction timeout (P2028)
 * while keeping every batch independently atomic and safe to rerun after partial failure.
 */
export const SEED_BATCH_CONFIG = {
  restaurantsBatchSize: 20,
  dishesBatchSize: 50,
  intentsBatchSize: 20,
  transactionOptions: {
    maxWait: 10_000,
    timeout: 30_000,
  },
} as const;

export function chunkArray<T>(items: readonly T[], batchSize: number): T[][] {
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error(`Batch size must be a positive integer, got ${batchSize}`);
  }
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    chunks.push(items.slice(i, i + batchSize));
  }
  return chunks;
}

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
 * Idempotent seed function. Safe to run multiple times without creating duplicates
 * or after a partial failure. Uses JSON files as the single source of truth (native
 * booleans and arrays), preserves all original IDs (R001..R120, D0001..D3000, 1..40),
 * raw spice levels (0..5), raw allergens, and conservative fish-allergen UNKNOWN status.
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

  const restaurantBatches = chunkArray(rawRestaurants, SEED_BATCH_CONFIG.restaurantsBatchSize);
  const dishBatches = chunkArray(rawDishes, SEED_BATCH_CONFIG.dishesBatchSize);
  const intentBatches = chunkArray(rawIntents, SEED_BATCH_CONFIG.intentsBatchSize);

  // 1. Restaurants FIRST (referenced by Dish.restaurantId)
  let restaurantsDone = 0;
  for (let idx = 0; idx < restaurantBatches.length; idx++) {
    const batch = restaurantBatches[idx]!;
    await prisma.$transaction(async (tx) => {
      for (const r of batch) {
        await tx.restaurant.upsert({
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
        });
      }
    }, SEED_BATCH_CONFIG.transactionOptions);
    restaurantsDone += batch.length;
    console.log(
      `Seeded restaurants batch ${idx + 1}/${restaurantBatches.length} (${restaurantsDone}/${rawRestaurants.length})`,
    );
  }

  // 2. Dishes SECOND (preserving raw allergens + conservative fish UNKNOWN status)
  let dishesDone = 0;
  for (let idx = 0; idx < dishBatches.length; idx++) {
    const batch = dishBatches[idx]!;
    await prisma.$transaction(async (tx) => {
      for (const d of batch) {
        const allergens = d.allergens.map((a) => a.toLowerCase());
        const allergenInfoStatus = inferAllergenInfoStatus(d.name, allergens);
        await tx.dish.upsert({
          where: { id: d.id },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            isJainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens,
            allergenInfoStatus,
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
            allergens,
            allergenInfoStatus,
            pricePaise: rupeesToPaise(d.price),
            prepMinutes: d.prep_minutes,
            rating: d.rating,
            isAvailable: true,
          },
        });
      }
    }, SEED_BATCH_CONFIG.transactionOptions);
    dishesDone += batch.length;
    if ((idx + 1) % 10 === 0 || idx === dishBatches.length - 1) {
      console.log(
        `Seeded dishes batch ${idx + 1}/${dishBatches.length} (${dishesDone}/${rawDishes.length})`,
      );
    }
  }

  // 3. Evaluation intents THIRD (all 40 rows preserved verbatim)
  let intentsDone = 0;
  for (let idx = 0; idx < intentBatches.length; idx++) {
    const batch = intentBatches[idx]!;
    await prisma.$transaction(async (tx) => {
      for (const intent of batch) {
        const templateKey = intent.text.trim().toLowerCase();
        await tx.evalIntent.upsert({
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
      }
    }, SEED_BATCH_CONFIG.transactionOptions);
    intentsDone += batch.length;
    console.log(
      `Seeded intents batch ${idx + 1}/${intentBatches.length} (${intentsDone}/${rawIntents.length})`,
    );
  }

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
