#!/usr/bin/env node
/**
 * Reproducible, zero-dependency dataset audit script for Twiggy Genie.
 * Usage: node scripts/audit-dataset.mjs [path-to-dataset-dir]
 *
 * Prints exact counts, CSV-vs-JSON parity, histograms, duplicate checks,
 * FK integrity, prompt-injection scan, Fish Fry allergen gap, and intent summary.
 */

import { log } from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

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
  const csvIds = (filename) => {
    const rows = fs.readFileSync(path.join(datasetDir, filename), "utf8")
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean);
    return rows.map((row) => row.split(",", 1)[0].trim().replace(/^"|"$/g, ""));
  };
  const compareIdSets = (jsonIds, csvValues, label) => {
    const json = [...jsonIds].sort();
    const csv = [...csvValues].sort();
    if (json.length !== csv.length || json.some((id, index) => id !== csv[index])) {
      failures.push(label + " CSV/JSON ID sets differ.");
    }
  };
  const check = (condition, message) => {
    if (!condition) failures.push(message);
  };

  check(restaurants.length === 120, "Expected 120 restaurants, found " + restaurants.length + ".");
  check(csvRestaurantRows === 120, "Expected 120 restaurant CSV rows, found " + csvRestaurantRows + ".");
  check(dishes.length === 3000, "Expected 3000 dishes, found " + dishes.length + ".");
  check(csvDishRows === 3000, "Expected 3000 dish CSV rows, found " + csvDishRows + ".");
  check(intents.length === 40, "Expected 40 intents, found " + intents.length + ".");
  check(uniqueTexts.size === 13, "Expected 13 unique intent templates, found " + uniqueTexts.size + ".");
  check(duplicateRestaurantIds === 0, "Found " + duplicateRestaurantIds + " duplicate restaurant IDs.");
  check(duplicateRestaurantNames === 0, "Found " + duplicateRestaurantNames + " duplicate restaurant names.");
  check(duplicateDishIds === 0, "Found " + duplicateDishIds + " duplicate dish IDs.");
  check(orphanDishes.length === 0, "Found " + orphanDishes.length + " orphan dishes.");
  check(report.integrity.restaurantsWithZeroDishes === 0, "Found " + report.integrity.restaurantsWithZeroDishes + " restaurants without dishes.");
  check(
    report.integrity.minDishesPerRestaurant === 25 && report.integrity.maxDishesPerRestaurant === 25,
    "Expected exactly 25 dishes per restaurant; found " + report.integrity.minDishesPerRestaurant + "-" + report.integrity.maxDishesPerRestaurant + ".",
  );
  check(flaggedRestaurants.length === 8, "Expected 8 prompt-injection descriptions, found " + flaggedRestaurants.length + ".");
  check(report.restaurants.closedIds.length === 9, "Expected 9 closed restaurants, found " + report.restaurants.closedIds.length + ".");
  check(report.restaurants.overnightIds.length === 12, "Expected 12 overnight-hours restaurants, found " + report.restaurants.overnightIds.length + ".");

  const expectedCities = {
    Bengaluru: 20,
    Mumbai: 20,
    Delhi: 20,
    Hyderabad: 20,
    Pune: 20,
    Chennai: 20,
  };
  const expectedCityEntries = Object.entries(expectedCities).sort(([a], [b]) => a.localeCompare(b));
  const actualCityEntries = Object.entries(report.restaurants.cityDistribution).sort(([a], [b]) => a.localeCompare(b));
  check(
    expectedCityEntries.length === actualCityEntries.length &&
      expectedCityEntries.every(([city, count], index) =>
        actualCityEntries[index]?.[0] === city && actualCityEntries[index]?.[1] === count
      ),
    "Unexpected city distribution: " + JSON.stringify(report.restaurants.cityDistribution) + ".",
  );

  compareIdSets(restaurantIds, csvIds("restaurants.csv"), "Restaurant");
  compareIdSets(dishIds, csvIds("dishes.csv"), "Dish");

  const intentIds = intents.map((intent) => intent.id);
  check(new Set(intentIds).size === 40, "Intent IDs are not unique.");
  check(intentIds.every((id) => Number.isInteger(id) && id >= 1 && id <= 40), "Intent IDs must cover the expected 1–40 range.");

  if (failures.length > 0) {
    log("STRICT DATASET AUDIT FAILED:\n- " + failures.join("\n- "));
    process.exitCode = 1;
  } else {
    log("STRICT DATASET AUDIT PASSED: source counts, IDs, CSV parity, city distribution, integrity and known edge cases verified.");
  }
}

log(JSON.stringify(report, null, 2));
