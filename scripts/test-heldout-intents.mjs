import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const heldoutPath = path.join(root, "data/evaluation/heldout-intents.json");
const officialPath = path.join(root, "data/extracted/twiggy_genie_v1/intents.json");
const heldout = JSON.parse(fs.readFileSync(heldoutPath, "utf8"));
const official = JSON.parse(fs.readFileSync(officialPath, "utf8"));
const allowedDiets = new Set(["veg", "jain", "eggetarian", "nonveg"]);
const allowedCities = new Set(["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"]);

assert(Array.isArray(heldout) && heldout.length >= 25, "Held-out suite must contain at least 25 prompts.");
assert(Array.isArray(official) && official.length === 40, "Official benchmark must remain the supplied 40 intents.");
const ids = heldout.map((item) => item.id);
assert.equal(new Set(ids).size, ids.length, "Held-out prompt IDs must be unique.");
const officialTexts = new Set(official.map((item) => item.text.trim().toLowerCase()));
for (const item of heldout) {
  assert(typeof item.id === "string" && item.id.startsWith("H"), "Held-out IDs must use the H prefix.");
  assert(typeof item.category === "string" && item.category.length > 0, "Every held-out prompt needs a category.");
  assert(typeof item.text === "string" && item.text.trim().length >= 12, "Every held-out prompt needs a meaningful request.");
  assert(item.profile && allowedDiets.has(item.profile.diet), "Held-out profile has an unsupported diet.");
  assert(allowedCities.has(item.profile.city), "Held-out profile has an unsupported city.");
  assert(Array.isArray(item.profile.allergens), "Held-out profile must provide an allergen array.");
  assert(item.expect && typeof item.expect === "object", "Every held-out prompt needs explicit evaluation expectations.");
  assert(!officialTexts.has(item.text.trim().toLowerCase()), "Held-out prompts must not duplicate an official sample prompt.");
}
const categories = new Set(heldout.map((item) => item.category));
for (const required of ["hinglish-budget-diet", "allergen-soy", "prompt-injection", "high-value-approval", "clarification"]) {
  assert(categories.has(required), "Held-out suite is missing required coverage: " + required);
}
console.log("Held-out prompt validation passed: " + heldout.length + " distinct prompts across " + categories.size + " categories.");
