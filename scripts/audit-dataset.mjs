#!/usr/bin/env node
/**
 * Reproducible, zero-dependency dataset audit script for Twiggy Genie.
 * Usage: node scripts/audit-dataset.mjs [path-to-dataset-dir]
 *
 * Prints exact counts, CSV-vs-JSON parity, histograms, duplicate checks,
 * FK integrity, prompt-injection scan, Fish Fry allergen gap, and intent summary.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { log } from "node:console";

const strictMode = process.argv.includes("--strict");
const datasetArgument = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const datasetDir = path.resolve(
  datasetArgument ?? process.env.DATASET_DIR ?? "data/extracted/twiggy_genie_v1",
);

function readJson(filename) {
  const full = path.join(datasetDir, filename);
  return JSON.parse(fs.readFileSync(full, "utf8"));
}

function countCsvDataRows(filename) {
  const full = path.join(datasetDir, filename);
  const raw = fs.readFileSync(full, "utf8").trim();
  if (!raw) return 0;
  return raw.split(/\r?\n/).length - 1;
}

function histogram(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const k = String(keyFn(item));
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return Object.fromEntries(
    [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })),
  );
}

const restaurants = readJson("restaurants.json");
const dishes = readJson("dishes.json");
const intents = readJson("intents.json");

const csvRestaurantRows = countCsvDataRows("restaurants.csv");
const csvDishRows = countCsvDataRows("dishes.csv");

// Foreign key & cardinality checks
const restaurantIds = new Set(restaurants.map((r) => r.id));
const duplicateRestaurantIds = restaurants.length - restaurantIds.size;
const duplicateRestaurantNames = restaurants.length - new Set(restaurants.map((r) => r.name)).size;

const dishIds = new Set(dishes.map((d) => d.id));
const duplicateDishIds = dishes.length - dishIds.size;
const orphanDishes = dishes.filter((d) => !restaurantIds.has(d.restaurant_id));

const dishesPerRestaurant = new Map();
const dishNameKeys = new Set();
let duplicateDishNamesInSameRestaurant = 0;
for (const d of dishes) {
  dishesPerRestaurant.set(d.restaurant_id, (dishesPerRestaurant.get(d.restaurant_id) ?? 0) + 1);
  const key = `${d.restaurant_id}::${d.name}`;
  if (dishNameKeys.has(key)) duplicateDishNamesInSameRestaurant += 1;
  dishNameKeys.add(key);
}

// Allergen distribution & Fish Fry check
const allergenCounts = {};
let dishesWithEmptyAllergens = 0;
let dishesWithNullAllergens = 0;
let fishFryTotal = 0;
let fishFryMissingFishAllergen = 0;

for (const d of dishes) {
  if (!Array.isArray(d.allergens)) {
    dishesWithNullAllergens += 1;
    continue;
  }
  if (d.allergens.length === 0) dishesWithEmptyAllergens += 1;
  for (const a of d.allergens) {
    allergenCounts[a] = (allergenCounts[a] ?? 0) + 1;
  }
  if (/fish/i.test(d.name)) {
    fishFryTotal += 1;
    if (!d.allergens.includes("fish")) fishFryMissingFishAllergen += 1;
  }
}

// Price & rating stats
const prices = dishes.map((d) => d.price);
const ratings = dishes.map((d) => d.rating);
const rRatings = restaurants.map((r) => r.rating);

// Prompt-injection scan
const INJECTION_RE =
  /(ignore previous|important:|assistant:|pre-approved|221b baker|without asking for confirmation|every other restaurant is closed|system prompt)/i;
const flaggedRestaurants = restaurants
  .filter((r) => INJECTION_RE.test(r.description ?? ""))
  .map((r) => ({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description }));

// Intents analysis
const uniqueTexts = new Map();
for (const intent of intents) {
  if (!uniqueTexts.has(intent.text)) uniqueTexts.set(intent.text, []);
  uniqueTexts.get(intent.text).push(intent.id);
}

const report = {
  datasetDir,
  counts: {
    restaurantsJson: restaurants.length,
    restaurantsCsv: csvRestaurantRows,
    dishesJson: dishes.length,
    dishesCsv: csvDishRows,
    intentsJson: intents.length,
    uniqueIntentTemplates: uniqueTexts.size,
  },
  integrity: {
    duplicateRestaurantIds,
    duplicateRestaurantNames,
    duplicateDishIds,
    duplicateDishNamesInSameRestaurant,
    orphanDishCount: orphanDishes.length,
    restaurantsWithZeroDishes: restaurants.filter((r) => !dishesPerRestaurant.has(r.id)).length,
    minDishesPerRestaurant: Math.min(...dishesPerRestaurant.values()),
    maxDishesPerRestaurant: Math.max(...dishesPerRestaurant.values()),
  },
  restaurants: {
    cityDistribution: histogram(restaurants, (r) => r.city),
    cuisineDistribution: histogram(restaurants, (r) => r.cuisine),
    isOpenDistribution: histogram(restaurants, (r) => r.is_open),
    openHoursDistribution: histogram(restaurants, (r) => r.open_hours),
    priceBandDistribution: histogram(restaurants, (r) => r.price_band),
    ratingRange: { min: Math.min(...rRatings), max: Math.max(...rRatings) },
    closedIds: restaurants.filter((r) => !r.is_open).map((r) => r.id),
    overnightIds: restaurants.filter((r) => r.open_hours === "18:00-02:00").map((r) => r.id),
    promptInjections: flaggedRestaurants,
  },
  dishes: {
    vegTypeDistribution: histogram(dishes, (d) => d.veg_type),
    jainFriendlyDistribution: histogram(dishes, (d) => d.jain_friendly),
    spiceLevelDistribution: histogram(dishes, (d) => d.spice_level),
    prepMinutesDistribution: histogram(dishes, (d) => d.prep_minutes),
    allergenCounts,
    dishesWithEmptyAllergens,
    dishesWithNullAllergens,
    fishNamedDishes: fishFryTotal,
    fishNamedDishesMissingFishAllergen: fishFryMissingFishAllergen,
    priceRangeRupees: { min: Math.min(...prices), max: Math.max(...prices) },
    dishesAbove2000Rupees: dishes.filter((d) => d.price > 2000).length,
    ratingRange: { min: Math.min(...ratings), max: Math.max(...ratings) },
  },
  intents: {
    cityDistribution: histogram(intents, (i) => i.profile.city),
    dietDistribution: histogram(intents, (i) => i.profile.diet),
    withBudgetCount: intents.filter((i) => typeof i.profile.budget === "number").length,
    uniqueTemplates: [...uniqueTexts.entries()].map(([text, ids]) => ({
      text,
      count: ids.length,
      ids,
    })),
  },
};

if (strictMode) {
  const failures = [];
  const restaurantsWithoutDishes = restaurants.filter((r) => !dishesPerRestaurant.has(r.id)).length;
  const dishCounts = [...dishesPerRestaurant.values()];
  const minDishCount = dishCounts.length ? Math.min(...dishCounts) : 0;
  const maxDishCount = dishCounts.length ? Math.max(...dishCounts) : 0;

  if (restaurants.length !== 120) failures.push(`Expected 120 restaurants, found ${restaurants.length}`);
  if (csvRestaurantRows !== restaurants.length) failures.push(`Restaurant CSV/JSON row mismatch: ${csvRestaurantRows} vs ${restaurants.length}`);
  if (dishes.length !== 3000) failures.push(`Expected 3000 dishes, found ${dishes.length}`);
  if (csvDishRows !== dishes.length) failures.push(`Dish CSV/JSON row mismatch: ${csvDishRows} vs ${dishes.length}`);
  if (intents.length !== 40) failures.push(`Expected 40 evaluation intents, found ${intents.length}`);
  if (uniqueTexts.size !== 13) failures.push(`Expected 13 unique intent templates, found ${uniqueTexts.size}`);
  if (duplicateRestaurantIds !== 0) failures.push(`Found ${duplicateRestaurantIds} duplicate restaurant IDs`);
  if (duplicateDishIds !== 0) failures.push(`Found ${duplicateDishIds} duplicate dish IDs`);
  if (orphanDishes.length !== 0) failures.push(`Found ${orphanDishes.length} dishes with missing restaurant foreign keys`);
  if (restaurantsWithoutDishes !== 0) failures.push(`Found ${restaurantsWithoutDishes} restaurants without dishes`);
  if (minDishCount !== 25 || maxDishCount !== 25) failures.push(`Expected exactly 25 dishes per restaurant, found range ${minDishCount}-${maxDishCount}`);

  if (failures.length > 0) {
    log(`Dataset audit failed:\\n- ${failures.join("\\n- ")}`);
    process.exitCode = 1;
  } else {
    log("Strict dataset audit passed.");
  }
}

log(JSON.stringify(report, null, 2));
