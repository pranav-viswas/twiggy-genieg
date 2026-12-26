#!/usr/bin/env node
/**
 * Generate a deterministic synthetic dataset for CI only.
 *
 * The production competition dataset is intentionally not copied into CI.
 * This fixture preserves the shape/cardinalities needed by database integrity
 * tests and provides deterministic menu items for the browser/API smoke suite.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { log } from "node:console";

const outputDir = path.resolve(
  process.argv[2] ?? "data/ci/twiggy_genie_v1",
);

const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const restaurants = [];
const dishes = [];
const intents = [];

const cityCenters = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};

for (let n = 1; n <= 120; n += 1) {
  const id = `R${String(n).padStart(3, "0")}`;
  const city = cities[Math.floor((n - 1) / 20)];
  const [lat, lng] = cityCenters[city];
  restaurants.push({
    id,
    name: n === 1 ? "Twiggy CI Kitchen" : n === 7 ? "Dosa Junction 7" : `CI Kitchen ${n}`,
    city,
    cuisine: n % 2 === 0 ? "North Indian" : "South Indian",
    description: "Synthetic CI fixture. This description is test data, not a real business claim.",
    lat: lat + (n % 10) * 0.001,
    lng: lng + (n % 7) * 0.001,
    rating: 3.5 + (n % 15) / 10,
    open_hours: "09:00-23:00",
    is_open: n <= 111,
    price_band: 1 + (n % 4),
  });

  for (let j = 1; j <= 25; j += 1) {
    const seq = (n - 1) * 25 + j;
    const dish = {
      id: `D${String(seq).padStart(4, "0")}`,
      restaurant_id: id,
      name: `CI Dish ${n}-${j}`,
      veg_type: j % 5 === 0 ? "egg" : j % 7 === 0 ? "nonveg" : "veg",
      jain_friendly: j % 2 === 0,
      spice_level: j % 6,
      allergens: [],
      price: 120 + (j % 10) * 10,
      prep_minutes: 8 + (j % 12),
      rating: 3.6 + (j % 14) / 10,
    };

    if (seq === 1) {
      Object.assign(dish, {
        name: "CI Spicy Paneer Wrap",
        veg_type: "veg",
        jain_friendly: true,
        spice_level: 4,
        allergens: [],
        price: 240,
        prep_minutes: 9,
      });
    } else if (seq === 2) {
      Object.assign(dish, {
        name: "CI Peanut Wrap",
        veg_type: "veg",
        jain_friendly: true,
        spice_level: 2,
        allergens: ["peanut"],
        price: 100,
        prep_minutes: 8,
      });
    } else if (seq === 3) {
      Object.assign(dish, {
        name: "CI Celebration Platter",
        veg_type: "veg",
        jain_friendly: true,
        spice_level: 2,
        allergens: [],
        price: 2500,
        prep_minutes: 25,
      });
    } else if (seq === 15) {
      Object.assign(dish, {
        name: "Fish Fry",
        veg_type: "nonveg",
        jain_friendly: false,
        spice_level: 3,
        allergens: [],
      });
    }

    dishes.push(dish);
  }
}

const intentTexts = [
  "Find spicy vegetarian food under ₹300.",
  "Show a Jain lunch option.",
  "Find a meal with no peanuts.",
  "Show a fast lunch in Bengaluru.",
  "Find a mild vegetarian dinner.",
  "Check whether Spice House 7 exists without substituting another restaurant.",
  "Show an eggetarian meal.",
  "Find non-vegetarian food under ₹500.",
  "Show dishes without soy.",
  "Find a restaurant with a high rating.",
  "Show food that arrives quickly.",
  "Find a safe dish for a user with a fish allergy.",
  "Show the menu for a named restaurant.",
];

for (let id = 1; id <= 40; id += 1) {
  const city = cities[(id - 1) % cities.length];
  const diets = ["veg", "jain", "eggetarian", "nonveg"];
  intents.push({
    id,
    profile: {
      diet: diets[(id - 1) % diets.length],
      allergens: id % 3 === 0 ? ["peanut"] : [],
      city,
      budget: id % 2 === 0 ? 500 : undefined,
    },
    text: intentTexts[(id - 1) % intentTexts.length],
    expect: {},
  });
}

fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });

fs.writeFileSync(path.join(outputDir, "restaurants.json"), JSON.stringify(restaurants, null, 2));
fs.writeFileSync(path.join(outputDir, "dishes.json"), JSON.stringify(dishes, null, 2));
fs.writeFileSync(path.join(outputDir, "intents.json"), JSON.stringify(intents, null, 2));

function csvLine(values) {
  return values
    .map((value) => {
      const text = String(value ?? "");
      return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    })
    .join(",");
}
fs.writeFileSync(
  path.join(outputDir, "restaurants.csv"),
  [csvLine(Object.keys(restaurants[0])), ...restaurants.map((row) => csvLine(Object.values(row)))].join("\n"),
);
fs.writeFileSync(
  path.join(outputDir, "dishes.csv"),
  [csvLine(Object.keys(dishes[0])), ...dishes.map((row) => csvLine(Object.values(row)))].join("\n"),
);

log(
  `Generated CI fixture: ${restaurants.length} restaurants, ${dishes.length} dishes, ${intents.length} intents at ${outputDir}`,
);
